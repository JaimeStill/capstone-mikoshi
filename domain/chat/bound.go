package chat

import (
	"context"
	"database/sql"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
	"uuid"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const subagentDescription = `Start a sub-agent over another context of the tree, the target, once a person approves it, unless a rule already allows it: the sub-agent reads the target's items with search, list, and read, follows the instruction, and answers in markdown, citing what it read by handle, and its answer is saved as an analysis item, text/markdown, under the name given, placed in the target. The call answers at once with the sub-agent's id and status running, and the sub-agent works while you go on; its result reaches you later as a message from the service holding its id, status, the analysis's id, and its content, or its error. Name the target by its id or by its path of names from the root, such as /projects/harbor; the call shows the person the target's id.`

const subagentPrompt = "You can start a sub-agent over any context of the tree with start_subagent: it reads that context with search, list, and read, follows your instruction, and saves its answer as an analysis there. The tool answers at once with the sub-agent's id, and the sub-agent works while you go on; at most {n} run at once. Each sub-agent's result reaches you later as a message from the service, not the person, holding its id, status, analysis id, and content. When nothing is left for you but to wait for sub-agents, end your turn; their results will wake you. Use relay_to_subagent to send a sub-agent a further message: a running one reads it at its next step, and a finished, stopped, or failed one resumes with its earlier work and saves a new analysis. Use stop_subagent when a sub-agent's work no longer serves the task. A person's message may name a sub-agent; one naming a sub-agent that isn't running reaches you with a note naming it and its state, for you to resume it, start a new one, or answer yourself."

const subagentParameters = `{
  "type": "object",
  "properties": {
    "target": {"type": "string", "description": "The context to analyze: its id, or its path of names from the root, such as /projects/harbor."},
    "instruction": {"type": "string", "description": "What the sub-agent is to find out or write, from the target's items."},
    "name": {"type": "string", "description": "The name of the analysis item the answer is saved as, such as harbor-summary.md."}
  },
  "required": ["target", "instruction", "name"],
  "additionalProperties": false
}`

const relayDescription = `Send a further message to a sub-agent you started, by its id. A running sub-agent reads it at its next step, and the call answers at once that the message is queued. A finished, stopped, or failed sub-agent resumes with its earlier work and the message as its next instruction, unless a rule now denies its target: the call answers at once as start_subagent does, with its id and status running, the sub-agent's new answer is saved as a new analysis under the same name in its target, and its result reaches you later as a message from the service. A resumed sub-agent counts toward the sub-agents that run at once.`

const relayParameters = `{
  "type": "object",
  "properties": {
    "subagent_id": {"type": "string", "description": "The sub-agent's id, as start_subagent answered it."},
    "text": {"type": "string", "description": "The message for the sub-agent."}
  },
  "required": ["subagent_id", "text"],
  "additionalProperties": false
}`

const stopDescription = `Stop a running sub-agent by its id: it saves nothing, and its status becomes stopped. The call answers at once, and the sub-agent's result, stopped, reaches you later as a message from the service. A sub-agent that is not running cannot be stopped.`

const stopParameters = `{
  "type": "object",
  "properties": {
    "subagent_id": {"type": "string", "description": "The sub-agent's id, as start_subagent answered it."}
  },
  "required": ["subagent_id"],
  "additionalProperties": false
}`

var errStopped = errors.New("the sub-agent was stopped")

type subagentArgs struct {
	Target      string `json:"target"`
	Instruction string `json:"instruction"`
	Name        string `json:"name"`
}

type startOutput struct {
	SubagentID string      `json:"subagent_id"`
	Target     string      `json:"target"`
	Name       string      `json:"name"`
	Status     ChildStatus `json:"status"`
}

type relayArgs struct {
	SubagentID string `json:"subagent_id"`
	Text       string `json:"text"`
}

type stopArgs struct {
	SubagentID string `json:"subagent_id"`
}

type relayOutput struct {
	SubagentID string      `json:"subagent_id"`
	Status     ChildStatus `json:"status"`
	Queued     bool        `json:"queued"`
}

type stopOutput struct {
	SubagentID string      `json:"subagent_id"`
	Status     ChildStatus `json:"status"`
}

type subagentResult struct {
	SubagentID string      `json:"subagent_id"`
	Target     string      `json:"target"`
	Name       string      `json:"name"`
	Status     ChildStatus `json:"status"`
	ItemID     string      `json:"item_id,omitempty"`
	Content    string      `json:"content,omitempty"`
	Error      string      `json:"error,omitempty"`
}

func decodeSubagent(args jsontext.Value) (subagentArgs, error) {
	var a subagentArgs
	if err := decodeArgs(subagentTool, args, &a); err != nil {
		return subagentArgs{}, err
	}
	switch {
	case strings.TrimSpace(a.Target) == "":
		return subagentArgs{}, errors.New("start_subagent: target is required")
	case strings.TrimSpace(a.Instruction) == "":
		return subagentArgs{}, errors.New("start_subagent: instruction is required and must not be empty")
	case strings.TrimSpace(a.Name) == "":
		return subagentArgs{}, errors.New("start_subagent: name is required and must not be empty")
	}
	return a, nil
}

func (b *binding) target(ctx context.Context, args jsontext.Value) (jsontext.Value, error) {
	a, err := decodeSubagent(args)
	if err != nil {
		return nil, err
	}
	tree := b.service.tree
	var found contexts.Context
	if id, perr := uuid.Parse(a.Target); perr == nil {
		found, err = tree.Find(ctx, id.String())
	} else {
		found, err = tree.Resolve(ctx, a.Target)
	}
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return nil, fmt.Errorf("start_subagent: no context is %q; name the target by its id or its path of names from the root", a.Target)
	case errors.Is(err, contexts.ErrValidation):
		return nil, fmt.Errorf("start_subagent: %w", err)
	case err != nil:
		return nil, fmt.Errorf("start_subagent: resolve the target: %w", err)
	}
	a.Target = found.ID
	raw, err := encode(a)
	return jsontext.Value(raw), err
}

func (b *binding) analyze(ctx context.Context, args jsontext.Value) (string, error) {
	a, err := decodeSubagent(args)
	if err != nil {
		return "", err
	}
	if b.answer == nil {
		return "", errors.New("start_subagent: runs only within a session's answer")
	}
	return b.answer.start(ctx, agent.CallID(ctx), a)
}

func (b *binding) relay(ctx context.Context, args jsontext.Value) (string, error) {
	var a relayArgs
	if err := decodeArgs(relayTool, args, &a); err != nil {
		return "", err
	}
	switch {
	case strings.TrimSpace(a.SubagentID) == "":
		return "", errors.New("relay_to_subagent: subagent_id is required")
	case strings.TrimSpace(a.Text) == "":
		return "", errors.New("relay_to_subagent: text is required and must not be empty")
	case b.answer == nil:
		return "", errors.New("relay_to_subagent: runs only within a session's answer")
	}
	return b.answer.relay(ctx, agent.CallID(ctx), a)
}

func (b *binding) stop(ctx context.Context, args jsontext.Value) (string, error) {
	var a stopArgs
	if err := decodeArgs(stopTool, args, &a); err != nil {
		return "", err
	}
	switch {
	case strings.TrimSpace(a.SubagentID) == "":
		return "", errors.New("stop_subagent: subagent_id is required")
	case b.answer == nil:
		return "", errors.New("stop_subagent: runs only within a session's answer")
	}
	return b.answer.halt(ctx, a.SubagentID)
}

func (s *Service) instructions() string {
	prompt := strings.ReplaceAll(subagentPrompt, "{n}", strconv.Itoa(s.policy.MaxSubagents))
	if s.policy.Instructions == "" {
		return prompt
	}
	return s.policy.Instructions + "\n\n" + prompt
}

type children struct {
	mu   sync.Mutex
	max  int
	list []*child
}

type child struct {
	id       string
	callID   string
	target   string
	name     string
	status   ChildStatus
	ended    bool
	held     bool
	saving   bool
	stopping bool
	halt     context.Context
	halted   context.CancelFunc
}

func (cs *children) running() []string {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	var ids []string
	for _, c := range cs.list {
		if c.held {
			ids = append(ids, c.id)
		}
	}
	return ids
}

func (cs *children) add(c *child) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	c.status, c.held = ChildRunning, true
	c.halt, c.halted = context.WithCancel(context.Background())
	cs.list = append(cs.list, c)
}

func (cs *children) end(c *child, status ChildStatus) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	c.status, c.ended = status, true
	c.halted()
}

func (cs *children) stop(id string) (status ChildStatus, found, stopped bool) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	for _, c := range slices.Backward(cs.list) {
		if c.id != id {
			continue
		}
		if c.ended || c.saving {
			return c.status, true, false
		}
		c.stopping = true
		c.halted()
		return c.status, true, true
	}
	return "", false, false
}

func (cs *children) save(c *child) bool {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	c.saving = !c.stopping
	return c.saving
}

func (cs *children) stopped(c *child) bool {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	return c.stopping
}

func (cs *children) release(callID string, _ []protocol.Item) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	for _, c := range cs.list {
		if c.callID == callID && c.ended && c.held {
			c.held = false
			return
		}
	}
}

func (a *Answer) start(ctx context.Context, callID string, in subagentArgs) (string, error) {
	s := a.service
	approval, approved := a.decided.approved(a.session, callID)
	if approval != nil {
		if was, err := decodeSubagent(jsontext.Value(approved)); err != nil || was.Target != in.Target {
			return "", fmt.Errorf("start_subagent: the target %q names another context than the one approved; call again to ask anew", in.Target)
		}
	}
	if ids := a.children.running(); len(ids) >= a.children.max {
		return "", fmt.Errorf("start_subagent: at most %d sub-agents run at once, and %d run: %s; end your turn to wait for their results", a.children.max, len(ids), strings.Join(ids, ", "))
	}
	session, err := s.store.startChild(ctx, a.session, callID, in.Target, in.Name)
	if err != nil {
		return "", fmt.Errorf("start_subagent: start the sub-agent: %w", err)
	}
	c := &child{id: session.ID, callID: callID, target: in.Target, name: in.Name}
	return a.launch(ctx, subagentTool, c, runOf{instruction: in.Instruction, approval: approval})
}

type runOf struct {
	instruction string
	prior       []protocol.Item
	approval    *items.Approval
	continues   string
}

func (a *Answer) launch(ctx context.Context, tool string, c *child, r runOf) (string, error) {
	a.children.add(c)
	a.emit(Event{Name: EventSubagentStarted, Data: SubagentStarted{Agent: c.id, CallID: c.callID, Target: c.target, Name: c.name}})
	err := agent.Start(ctx, func(ctx context.Context) []protocol.Item {
		running, cancel := context.WithCancel(ctx)
		unhook := context.AfterFunc(c.halt, cancel)
		item, text, err := a.run(running, c, r)
		unhook()
		cancel()
		return a.finish(ctx, c, item, text, err)
	})
	if err != nil {
		a.finish(ctx, c, "", "", err)
		a.children.release(c.callID, nil)
		return "", fmt.Errorf("%s: %w", tool, err)
	}
	return encode(startOutput{SubagentID: c.id, Target: c.target, Name: c.name, Status: ChildRunning})
}

func (a *Answer) relay(ctx context.Context, callID string, in relayArgs) (string, error) {
	run, err := a.subagent(ctx, relayTool, in.SubagentID)
	if err != nil {
		return "", err
	}
	if run.Status == ChildRunning || run.Status == ChildPaused {
		if err := a.service.store.relay(ctx, a.contextID, a.session, run.ID, in.Text); err != nil {
			return "", fmt.Errorf("relay_to_subagent: queue the message: %w", err)
		}
		return encode(relayOutput{SubagentID: run.ID, Status: run.Status, Queued: true})
	}
	return a.resumeSubagent(ctx, callID, run, in.Text)
}

func (a *Answer) subagent(ctx context.Context, tool, id string) (childRun, error) {
	parsed, err := uuid.Parse(id)
	if err != nil {
		return childRun{}, fmt.Errorf("%s: %q names no sub-agent of this session", tool, id)
	}
	run, err := a.service.store.child(ctx, a.session, parsed.String())
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return childRun{}, fmt.Errorf("%s: %q names no sub-agent of this session", tool, id)
	case err != nil:
		return childRun{}, fmt.Errorf("%s: read the sub-agent: %w", tool, err)
	}
	return run, nil
}

func (a *Answer) resumeSubagent(ctx context.Context, callID string, run childRun, text string) (string, error) {
	s := a.service
	if ids := a.children.running(); len(ids) >= a.children.max {
		return "", fmt.Errorf("relay_to_subagent: at most %d sub-agents run at once, and %d run: %s; end your turn to wait for their results", a.children.max, len(ids), strings.Join(ids, ", "))
	}
	if run.Name == nil {
		return "", fmt.Errorf("relay_to_subagent: sub-agent %s names no analysis to save its answer as, so it cannot resume", run.ID)
	}
	prior, err := s.store.items(ctx, run.ID)
	if err != nil {
		return "", fmt.Errorf("relay_to_subagent: read the sub-agent's turns: %w", err)
	}
	if open := agent.Unanswered(prior); len(open) > 0 {
		return "", fmt.Errorf("relay_to_subagent: sub-agent %s stopped at its call of %s, which waits on a person's decision, so it cannot resume", run.ID, open[0].Name)
	}
	args, err := encode(subagentArgs{Target: run.Target, Instruction: text, Name: *run.Name})
	if err != nil {
		return "", err
	}
	effect, err := s.Policy(a.contextID).Decide(ctx, agent.Call{Tool: subagentTool, Key: subagentKey, Arguments: jsontext.Value(args), Default: agent.Ask})
	if err != nil {
		return "", fmt.Errorf("relay_to_subagent: %w", err)
	}
	if effect == agent.Deny {
		return "", fmt.Errorf("relay_to_subagent: the policy denies start_subagent over sub-agent %s's target, %s, so it cannot resume", run.ID, run.Target)
	}
	resumed, err := s.store.resumeChild(ctx, a.session, run.ID)
	if err != nil {
		return "", fmt.Errorf("relay_to_subagent: resume the sub-agent: %w", err)
	}
	if !resumed {
		return "", fmt.Errorf("relay_to_subagent: sub-agent %s already runs; relay to it again to queue the message", run.ID)
	}
	c := &child{id: run.ID, callID: callID, target: run.Target, name: *run.Name}
	r := runOf{instruction: text, prior: prior, approval: run.approval()}
	if run.ItemID != nil {
		r.continues = *run.ItemID
	}
	return a.launch(ctx, relayTool, c, r)
}

func (a *Answer) halt(ctx context.Context, id string) (string, error) {
	if parsed, err := uuid.Parse(id); err == nil {
		id = parsed.String()
	}
	status, found, stopped := a.children.stop(id)
	switch {
	case stopped:
		return encode(stopOutput{SubagentID: id, Status: ChildStopped})
	case found && status == ChildRunning:
		return "", fmt.Errorf("stop_subagent: sub-agent %s is saving its answer and can no longer be stopped", id)
	case found:
		return "", fmt.Errorf("stop_subagent: sub-agent %s is %s, not running", id, status)
	}
	run, err := a.subagent(ctx, stopTool, id)
	if err != nil {
		return "", err
	}
	if run.Status == ChildRunning {
		return "", fmt.Errorf("stop_subagent: sub-agent %s does not run in this answer", id)
	}
	return "", fmt.Errorf("stop_subagent: sub-agent %s is %s, not running", id, run.Status)
}

func (a *Answer) run(ctx context.Context, c *child, r runOf) (string, string, error) {
	s := a.service
	var taken []queuedRow
	session := slices.Clone(r.prior)
	loop := agent.Loop{
		Client:       s.policy.Agent,
		Model:        s.policy.Model,
		Instructions: s.policy.Instructions,
		Tools:        s.bind(c.target, c.id, r.prior, nil).reading(),
		Policy:       s.Policy(c.target),
		MaxCalls:     s.policy.MaxCalls,
		Before: func(ctx context.Context, call int) ([]protocol.Item, error) {
			if call == 1 {
				return []protocol.Item{userText(r.instruction)}, nil
			}
			queued, err := s.store.take(ctx, a.session, a.holder, s.policy.Lease, func(m queuedRow) bool { return m.to(c.id) })
			if err != nil {
				return nil, err
			}
			taken = queued
			items := make([]protocol.Item, 0, len(taken))
			for _, m := range taken {
				a.emit(Event{Name: EventMessageStarted, Data: MessageStarted{ID: m.ID, Text: m.Text, Agent: c.id}})
				items = append(items, userText(m.Text))
			}
			return items, nil
		},
		OnEvent: func(e protocol.Event) {
			if d, ok := e.(protocol.OutputTextDelta); ok {
				a.emit(Event{Name: EventTextDelta, Data: TextDelta{Delta: d.Delta, Agent: c.id}})
			}
		},
		OnToolCall: func(fc protocol.FunctionCall) {
			a.emit(Event{Name: EventToolCall, Data: ToolCall{CallID: fc.CallID, Name: fc.Name, Arguments: fc.Arguments, Agent: c.id}})
		},
		OnToolResult: func(fc protocol.FunctionCall, out protocol.FunctionCallOutput) {
			a.emit(Event{Name: EventToolResult, Data: ToolResult{CallID: fc.CallID, Name: fc.Name, Output: out.Output, Agent: c.id}})
		},
		OnTurn: func(ctx context.Context, turn agent.Turn) error {
			next := append(session, turn.Items()...)
			hold := func(ctx context.Context, tx *sqlate.Tx, _ *event.Queue) error {
				return s.store.takeIn(ctx, tx, a.session, a.holder, s.policy.Lease, taken)
			}
			citations, err := s.commit(ctx, c.id, turn, interactions(turn), hold, func(context.Context, *sqlate.Tx) ([]protocol.Item, error) {
				return next, nil
			}, false)
			if err != nil {
				return err
			}
			session = next
			a.emit(Event{Name: EventTurnCommitted, Data: TurnCommitted{Call: turn.Call, Citations: citations, Agent: c.id}})
			return nil
		},
	}
	result, err := loop.Run(ctx, r.prior)
	if err != nil {
		return "", "", fmt.Errorf("the sub-agent failed: %w", err)
	}
	if len(result.Pending) > 0 {
		return "", "", fmt.Errorf("the sub-agent stopped at its call of %s, which waits on a person's decision", result.Pending[0].Call.Name)
	}
	text := answerText(result.Response.Output)
	if strings.TrimSpace(text) == "" {
		return "", "", errors.New("the sub-agent answered with no text")
	}
	if !a.children.save(c) {
		return "", "", errStopped
	}
	item, err := s.createAnalysis(ctx, items.CreateAnalysis{
		Name:      c.name,
		MediaType: answerMediaType,
		Origin: items.Origin{
			ContextID:         a.contextID,
			SessionID:         a.session,
			TargetContextID:   c.target,
			Model:             s.served(ctx, result.Response.Model),
			SystemPrompt:      new(s.policy.Instructions),
			Instruction:       new(r.instruction),
			Citations:         itemCitations(cite(text, session)),
			Approval:          r.approval,
			SubagentSessionID: c.id,
			Continues:         r.continues,
		},
	}, []byte(text))
	if err != nil {
		return "", "", fmt.Errorf("save the analysis: %w", err)
	}
	return item.ID, text, nil
}

func (a *Answer) finish(ctx context.Context, c *child, itemID, text string, err error) []protocol.Item {
	status := ChildFinished
	switch {
	case err != nil && a.children.stopped(c):
		status, err = ChildStopped, errStopped
	case err != nil:
		status = ChildFailed
	}
	if ended := a.service.store.endChild(ctx, c.id, status, itemID); ended != nil {
		status, err = ChildFailed, errors.Join(err, fmt.Errorf("record the sub-agent's end: %w", ended))
	}
	a.children.end(c, status)
	finished := SubagentFinished{Agent: c.id, Status: status}
	result := subagentResult{SubagentID: c.id, Target: c.target, Name: c.name, Status: status, ItemID: itemID, Content: text}
	if status == ChildFinished {
		finished.ItemID = itemID
	} else {
		result.Error = err.Error()
	}
	a.emit(Event{Name: EventSubagentFinished, Data: finished})
	raw, _ := json.Marshal(result, jsontext.AllowInvalidUTF8(true))
	return []protocol.Item{protocol.Message{
		Role:    protocol.RoleUser,
		Content: []protocol.ContentPart{protocol.InputText{Text: string(raw)}},
	}}
}
