package chat

import (
	"cmp"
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

const subagentDescription = `Start a sub-agent over another context of the tree, the target, once a person approves it, unless a rule already allows it: the sub-agent reads the target with search, list, read, and history, follows the instruction, and answers in markdown, citing what it read by handle, and its answer is saved as an analysis item, text/markdown, under the name given, placed in the target. The call answers at once with the sub-agent's id and status running, and the sub-agent works while you go on; its result reaches you later as a message from the service holding its id, status, the analysis's id, and its content, or its error. Name the target by its id or by its path of names from the root, such as /projects/harbor; the call shows the person the target's id.`

const subagentPrompt = "You can start a sub-agent over any context of the tree with start_subagent: it reads that context with search, list, read, and history, follows your instruction, and saves its answer as an analysis there. The tool answers at once with the sub-agent's id, and the sub-agent works while you go on; at most {n} run at once. Each sub-agent's result reaches you later as a message from the service, not the person, holding its id, status, analysis id, and content. When nothing is left for you but to wait for sub-agents, end your turn; their results will wake you. Use relay_to_subagent to send a sub-agent a further message: a running one reads it at its next step, and a finished, stopped, or failed one resumes with its earlier work and saves a new analysis. Use stop_subagent when a sub-agent's work no longer serves the task. A person's message may name a sub-agent; one naming a sub-agent that isn't running reaches you with a note naming it and its state, for you to resume it, start a new one, or answer yourself."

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

const stopDescription = `Stop a running sub-agent by its id: it saves nothing, and its status becomes stopped. The call answers once the sub-agent has stopped, and the sub-agent's result, stopped, reaches you as a message from the service ahead of your next step. A sub-agent that is not running cannot be stopped.`

const stopParameters = `{
  "type": "object",
  "properties": {
    "subagent_id": {"type": "string", "description": "The sub-agent's id, as start_subagent answered it."}
  },
  "required": ["subagent_id"],
  "additionalProperties": false
}`

var errStopped = errors.New("the sub-agent was stopped")

const cutOff = "the sub-agent was stopped: the answer that ran it was cut off"

type pausedError struct {
	asks []Interaction
}

func (p pausedError) Error() string {
	return fmt.Sprintf("the sub-agent stopped at %d calls that wait on a person's decision", len(p.asks))
}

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
	id        string
	callID    string
	startCall string
	target    string
	name      string
	status    ChildStatus
	asks      []Interaction
	result    string
	ended     bool
	saving    bool
	stopping  bool
	halt      context.Context
	halted    context.CancelFunc
	done      chan struct{}
}

func (cs *children) running() []string {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	var ids []string
	for _, c := range cs.list {
		if c.status == ChildRunning {
			ids = append(ids, c.id)
		}
	}
	return ids
}

func (cs *children) free() bool {
	return len(cs.running()) < cs.max
}

func (cs *children) add(c *child) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	c.status, c.done = ChildRunning, make(chan struct{})
	c.halt, c.halted = context.WithCancel(context.Background())
	cs.list = append(cs.list, c)
}

func (cs *children) end(c *child, status ChildStatus, result string) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	c.status, c.result, c.ended = status, result, true
	c.halted()
}

func (cs *children) pause(c *child, asks []Interaction) bool {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	if c.stopping {
		return false
	}
	c.status, c.asks = ChildPaused, asks
	c.halted()
	return true
}

func (cs *children) paused() []Interaction {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	var waiting []*child
	for _, c := range cs.list {
		if c.status == ChildPaused {
			waiting = append(waiting, c)
		}
	}
	slices.SortStableFunc(waiting, func(a, b *child) int { return strings.Compare(a.id, b.id) })
	var out []Interaction
	for _, c := range waiting {
		out = append(out, c.asks...)
	}
	return out
}

func (cs *children) stop(id string) (status ChildStatus, done <-chan struct{}, found, stopped bool) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	for _, c := range slices.Backward(cs.list) {
		if c.id != id {
			continue
		}
		if c.ended || c.saving || c.status == ChildPaused {
			return c.status, nil, true, false
		}
		c.stopping = true
		c.halted()
		return c.status, c.done, true, true
	}
	return "", nil, false, false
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

func (cs *children) release(_ string, items []protocol.Item) {
	text, ok := resultText(items)
	if !ok {
		return
	}
	cs.mu.Lock()
	defer cs.mu.Unlock()
	for _, c := range cs.list {
		if c.ended && c.done != nil && c.result == text {
			close(c.done)
			c.done = nil
			return
		}
	}
}

func resultText(items []protocol.Item) (string, bool) {
	if len(items) != 1 {
		return "", false
	}
	m, ok := items[0].(protocol.Message)
	if !ok || len(m.Content) != 1 {
		return "", false
	}
	t, ok := m.Content[0].(protocol.InputText)
	return t.Text, ok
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
		return "", fmt.Errorf("start_subagent: at most %d sub-agents run at once, and %d are running: %s; end your turn to wait for their results", a.children.max, len(ids), strings.Join(ids, ", "))
	}
	session, err := s.store.startChild(ctx, a.session, callID, in.Target, in.Name, in.Instruction)
	if err != nil {
		return "", fmt.Errorf("start_subagent: start the sub-agent: %w", err)
	}
	c := &child{id: session.ID, callID: callID, startCall: callID, target: in.Target, name: in.Name}
	return a.launch(ctx, subagentTool, c, runOf{instruction: in.Instruction, approval: approval})
}

type runOf struct {
	instruction string
	prior       []protocol.Item
	approval    *items.Approval
	continues   string
	decisions   []agent.Decision
	queued      []queuedRow
}

func (a *Answer) launch(ctx context.Context, tool string, c *child, r runOf) (string, error) {
	s := a.service
	a.children.add(c)
	callID := c.callID
	if callID == "" {
		callID = c.startCall
	}
	a.emit(Event{Name: EventSubagentStarted, Data: SubagentStarted{Agent: c.id, CallID: callID, Target: c.target, Name: c.name}})
	var err error
	if r.decisions == nil {
		r.queued, err = s.store.take(ctx, a.session, a.holder, s.policy.Lease, func(m queuedRow) bool { return m.to(c.id) })
	}
	if err == nil {
		err = agent.Start(ctx, func(ctx context.Context) []protocol.Item {
			running, cancel := context.WithCancel(ctx)
			unhook := context.AfterFunc(c.halt, cancel)
			item, text, err := a.run(running, c, r)
			unhook()
			cancel()
			if p, ok := errors.AsType[pausedError](err); ok {
				if err = a.pause(ctx, c, p.asks); err == nil {
					return nil
				}
			}
			return a.finish(ctx, c, item, text, err, true)
		})
	}
	if err != nil {
		ended := a.finish(ctx, c, "", "", err, c.callID == "")
		if c.callID == "" {
			a.late = append(a.late, ended...)
		}
		return "", fmt.Errorf("%s: %w", tool, err)
	}
	return encode(startOutput{SubagentID: c.id, Target: c.target, Name: c.name, Status: ChildRunning})
}

func (a *Answer) pause(ctx context.Context, c *child, asks []Interaction) error {
	if err := a.service.store.pauseChild(ctx, c.id); err != nil {
		return fmt.Errorf("the sub-agent could not pause: %w", err)
	}
	listed := make([]Interaction, len(asks))
	for i, p := range asks {
		p.CallID = childCall(c.startCall, p.CallID)
		listed[i] = p
	}
	if !a.children.pause(c, listed) {
		return errStopped
	}
	a.emit(Event{Name: EventSubagentPaused, Data: SubagentPaused{Agent: c.id, Interactions: listed}})
	return nil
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
		return "", fmt.Errorf("relay_to_subagent: at most %d sub-agents run at once, and %d are running: %s; end your turn to wait for their results", a.children.max, len(ids), strings.Join(ids, ", "))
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
	resumed, err := s.store.resumeChild(ctx, a.session, run.ID, text)
	if err != nil {
		return "", fmt.Errorf("relay_to_subagent: resume the sub-agent: %w", err)
	}
	if !resumed {
		return "", fmt.Errorf("relay_to_subagent: sub-agent %s already runs; relay to it again to queue the message", run.ID)
	}
	c := &child{id: run.ID, callID: callID, startCall: run.CallID, target: run.Target, name: *run.Name}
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
	status, done, found, stopped := a.children.stop(id)
	switch {
	case stopped:
		select {
		case <-done:
		case <-ctx.Done():
			return "", fmt.Errorf("stop_subagent: wait for sub-agent %s to stop: %w", id, ctx.Err())
		}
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
	var (
		taken []queuedRow
		asked []Interaction
	)
	session := slices.Clone(r.prior)
	loop := agent.Loop{
		Client:       s.policy.Agent,
		Model:        s.policy.Model,
		Instructions: s.policy.Instructions,
		Tools:        s.bind(c.target, c.id, r.prior, nil).reading(),
		Policy:       s.Policy(c.target),
		MaxCalls:     s.policy.MaxCalls,
		Before: func(ctx context.Context, call int) ([]protocol.Item, error) {
			var items []protocol.Item
			if call == 1 && r.decisions == nil {
				items = append(items, userText(r.instruction))
				taken = r.queued
			} else {
				queued, err := s.store.take(ctx, a.session, a.holder, s.policy.Lease, func(m queuedRow) bool { return m.to(c.id) })
				if err != nil {
					return nil, err
				}
				taken = queued
			}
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
			pending := interactions(turn)
			hold := func(ctx context.Context, tx *sqlate.Tx, _ *event.Queue) error {
				return s.store.takeIn(ctx, tx, a.session, a.holder, s.policy.Lease, taken)
			}
			citations, err := s.commit(ctx, c.id, turn, pending, hold, func(context.Context, *sqlate.Tx) ([]protocol.Item, error) {
				return next, nil
			}, false)
			if err != nil {
				return err
			}
			session, asked, taken = next, pending, nil
			a.emit(Event{Name: EventTurnCommitted, Data: TurnCommitted{Call: turn.Call, Citations: citations, Agent: c.id}})
			return nil
		},
	}
	var (
		result agent.Result
		err    error
	)
	if r.decisions != nil {
		result, err = loop.Resume(ctx, r.prior, r.decisions)
	} else {
		result, err = loop.Run(ctx, r.prior)
	}
	if err != nil {
		return "", "", fmt.Errorf("the sub-agent failed: %w", err)
	}
	if len(result.Pending) > 0 {
		return "", "", pausedError{asks: asked}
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

func (a *Answer) finish(ctx context.Context, c *child, itemID, text string, err error, keep bool) []protocol.Item {
	status := ChildFinished
	switch {
	case err != nil && a.children.stopped(c):
		status, err = ChildStopped, errStopped
	case err != nil:
		status = ChildFailed
	}
	result := subagentResult{SubagentID: c.id, Target: c.target, Name: c.name, Status: status, ItemID: itemID, Content: text}
	if status != ChildFinished {
		result.Error = err.Error()
	}
	var held string
	if keep {
		held = result.encode()
	}
	kept, ended := a.service.store.endChild(ctx, c.id, status, itemID, held)
	if ended != nil {
		status, err = ChildFailed, errors.Join(err, fmt.Errorf("record the sub-agent's end: %w", ended))
		result.Status, result.Error = status, err.Error()
	}
	raw := result.encode()
	if ended == nil && kept != "" {
		a.kept.add(kept, raw)
	}
	finished := SubagentFinished{Agent: c.id, Status: status}
	if status == ChildFinished {
		finished.ItemID = itemID
	}
	a.children.end(c, status, raw)
	a.emit(Event{Name: EventSubagentFinished, Data: finished})
	return []protocol.Item{userText(raw)}
}

func (r subagentResult) encode() string {
	raw, _ := json.Marshal(r, jsontext.AllowInvalidUTF8(true))
	return string(raw)
}

func (r subagentResult) presented() SubagentResult {
	return SubagentResult{
		Item: userText(r.encode()), SubagentID: r.SubagentID, Target: r.Target, Name: r.Name,
		Status: r.Status, ItemID: r.ItemID, Content: r.Content, Error: r.Error,
	}
}

func presentTurns(turns []Turn, children []Child) {
	ids := make(map[string]bool, len(children))
	for _, c := range children {
		ids[c.ID] = true
	}
	if len(ids) == 0 {
		return
	}
	for i := range turns {
		for j, item := range turns[i].Items {
			turns[i].Items[j] = present(item, ids)
		}
	}
}

func present(item protocol.Item, children map[string]bool) protocol.Item {
	m, ok := item.(protocol.Message)
	if !ok || m.Role != protocol.RoleUser || len(m.Content) != 1 {
		return item
	}
	t, ok := m.Content[0].(protocol.InputText)
	if !ok {
		return item
	}
	var r subagentResult
	if json.Unmarshal([]byte(t.Text), &r, json.RejectUnknownMembers(true)) == nil && children[r.SubagentID] && knownStatus(r.Status) {
		result := r.presented()
		result.Item = item
		return result
	}
	if to, text, ok := redirected(t.Text, children); ok {
		m.Content = []protocol.ContentPart{protocol.InputText{Text: text}}
		return RedirectedMessage{Message: m, To: to}
	}
	return item
}

func redirected(text string, children map[string]bool) (to, person string, ok bool) {
	note := strings.Split(redirectNote, "%s")
	rest, ok := strings.CutPrefix(text, note[0])
	if !ok {
		return "", "", false
	}
	to, rest, ok = strings.Cut(rest, note[1])
	if !ok || !children[to] {
		return "", "", false
	}
	status, person, ok := strings.Cut(rest, note[2])
	if !ok || !knownStatus(ChildStatus(status)) {
		return "", "", false
	}
	return to, person, true
}

func knownStatus(s ChildStatus) bool {
	return slices.Contains([]ChildStatus{ChildRunning, ChildPaused, ChildFinished, ChildStopped, ChildFailed}, s)
}

type kept struct {
	mu   sync.Mutex
	list []keptResult
}

type keptResult struct {
	id   string
	text string
}

func (k *kept) add(id, text string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.list = append(k.list, keptResult{id: id, text: text})
}

func (k *kept) taken(input []protocol.Item) []string {
	k.mu.Lock()
	defer k.mu.Unlock()
	var ids []string
	for _, item := range input {
		m, ok := item.(protocol.Message)
		if !ok || m.Role != protocol.RoleUser || len(m.Content) != 1 {
			continue
		}
		t, ok := m.Content[0].(protocol.InputText)
		if !ok {
			continue
		}
		at := slices.IndexFunc(k.list, func(r keptResult) bool { return r.text == t.Text && !slices.Contains(ids, r.id) })
		if at >= 0 {
			ids = append(ids, k.list[at].id)
		}
	}
	return ids
}

func (k *kept) drop(ids []string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.list = slices.DeleteFunc(k.list, func(r keptResult) bool { return slices.Contains(ids, r.id) })
}

func (a *Answer) sweep(ctx context.Context) ([]protocol.Item, []deferred, error) {
	rows, err := a.service.store.held(ctx, a.session)
	if err != nil {
		return nil, nil, err
	}
	var (
		out     []protocol.Item
		cut     []heldRow
		waiting []deferred
	)
	for _, row := range rows {
		if row.ResultID != nil && row.Result != nil {
			a.kept.add(*row.ResultID, *row.Result)
			out = append(out, userText(*row.Result))
		}
		if row.Status == ChildRunning && (len(cut) == 0 || cut[len(cut)-1].ID != row.ID) {
			cut = append(cut, row)
		}
		if row.Status == ChildPaused && row.DecisionID != nil && !slices.ContainsFunc(waiting, func(d deferred) bool { return d.id == row.ID }) {
			waiting = append(waiting, deferred{id: row.ID, decision: *row.DecisionID})
		}
	}
	slices.SortStableFunc(waiting, func(x, y deferred) int {
		return cmp.Or(strings.Compare(x.decision, y.decision), strings.Compare(x.id, y.id))
	})
	for _, row := range cut {
		r := subagentResult{SubagentID: row.ID, Target: row.Target, Status: ChildStopped, Error: cutOff}
		if row.Name != nil {
			r.Name = *row.Name
		}
		text := r.encode()
		id, err := a.service.store.cutChild(ctx, row.ID, text)
		if err != nil {
			return nil, nil, err
		}
		if id != "" {
			a.kept.add(id, text)
			out = append(out, userText(text))
		}
	}
	return out, waiting, nil
}

type deferred struct {
	id       string
	decision string
}

type paused struct {
	run childRun
	r   runOf
}

func (a *Answer) waiting(ctx context.Context, waiting []deferred, r *resumption) ([]paused, error) {
	s := a.service
	var out []paused
	for _, d := range waiting {
		rows, err := s.store.decided(ctx, d.id, d.decision)
		if err != nil {
			return nil, fmt.Errorf("read sub-agent %s's decisions: %w", d.id, err)
		}
		w, err := a.resumable(ctx, d.id, func(prior []protocol.Item) []agent.Decision { return recorded(rows, prior) })
		if err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	if r == nil {
		return out, nil
	}
	for _, id := range r.children(a.session) {
		w, err := a.resumable(ctx, id, func(prior []protocol.Item) []agent.Decision { return r.decisions(id, prior) })
		if err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, nil
}

func (a *Answer) resumable(ctx context.Context, id string, decide func([]protocol.Item) []agent.Decision) (paused, error) {
	s := a.service
	run, err := s.store.child(ctx, a.session, id)
	if err != nil {
		return paused{}, fmt.Errorf("read sub-agent %s: %w", id, err)
	}
	prior, err := s.store.items(ctx, id)
	if err != nil {
		return paused{}, fmt.Errorf("read sub-agent %s's turns: %w", id, err)
	}
	if run.Name == nil {
		return paused{}, fmt.Errorf("sub-agent %s names no analysis to save its answer as", id)
	}
	instruction := firstText(prior)
	if run.Instruction != nil {
		instruction = *run.Instruction
	}
	w := paused{run: run, r: runOf{instruction: instruction, prior: prior, approval: run.approval(), decisions: decide(prior)}}
	if run.ItemID != nil {
		w.r.continues = *run.ItemID
	}
	return w, nil
}

func recorded(rows []decidedRow, prior []protocol.Item) []agent.Decision {
	var out []agent.Decision
	for _, fc := range agent.Unanswered(prior) {
		at := slices.IndexFunc(rows, func(r decidedRow) bool { return r.CallID == fc.CallID })
		if at < 0 {
			continue
		}
		d := agent.Decision{CallID: fc.CallID, Approve: rows[at].Decision == DecisionApprove}
		if rows[at].Note != nil {
			d.Note = *rows[at].Note
		}
		out = append(out, d)
	}
	return out
}

func (a *Answer) proceed(ctx context.Context, waiting []paused) ([]paused, error) {
	for i, w := range waiting {
		if !a.children.free() {
			return waiting[i:], nil
		}
		if err := a.service.store.continueChild(ctx, a.session, w.run.ID); err != nil {
			return waiting[i:], err
		}
		c := &child{id: w.run.ID, startCall: w.run.CallID, target: w.run.Target, name: *w.run.Name}
		if _, err := a.launch(ctx, subagentTool, c, w.r); err != nil && ctx.Err() != nil {
			return waiting[i+1:], err
		}
	}
	return nil, nil
}

func firstText(items []protocol.Item) string {
	for _, item := range items {
		if m, ok := item.(protocol.Message); ok && m.Role == protocol.RoleUser {
			for _, part := range m.Content {
				if t, ok := part.(protocol.InputText); ok {
					return t.Text
				}
			}
		}
	}
	return ""
}
