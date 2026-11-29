package chat

import (
	"context"
	"database/sql"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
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
	id     string
	callID string
	target string
	name   string
	status ChildStatus
	ended  bool
	held   bool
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
	cs.list = append(cs.list, c)
}

func (cs *children) end(c *child, status ChildStatus) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	c.status, c.ended = status, true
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
	a.children.add(c)
	a.emit(Event{Name: EventSubagentStarted, Data: SubagentStarted{Agent: c.id, CallID: callID, Target: c.target, Name: c.name}})
	err = agent.Start(ctx, func(ctx context.Context) []protocol.Item {
		item, text, err := a.run(ctx, c, in, approval)
		return a.finish(ctx, c, item, text, err)
	})
	if err != nil {
		a.finish(ctx, c, "", "", err)
		a.children.release(callID, nil)
		return "", fmt.Errorf("start_subagent: %w", err)
	}
	return encode(startOutput{SubagentID: c.id, Target: c.target, Name: c.name, Status: ChildRunning})
}

func (a *Answer) run(ctx context.Context, c *child, in subagentArgs, approval *items.Approval) (string, string, error) {
	s := a.service
	var (
		session []protocol.Item
		taken   []queuedRow
	)
	loop := agent.Loop{
		Client:       s.policy.Agent,
		Model:        s.policy.Model,
		Instructions: s.policy.Instructions,
		Tools:        s.bind(in.Target, c.id, nil, nil).reading(),
		Policy:       s.Policy(in.Target),
		MaxCalls:     s.policy.MaxCalls,
		Before: func(ctx context.Context, call int) ([]protocol.Item, error) {
			if call == 1 {
				return []protocol.Item{userText(in.Instruction)}, nil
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
	result, err := loop.Run(ctx, nil)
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
	item, err := s.createAnalysis(ctx, items.CreateAnalysis{
		Name:      in.Name,
		MediaType: answerMediaType,
		Origin: items.Origin{
			ContextID:       a.contextID,
			SessionID:       a.session,
			TargetContextID: in.Target,
			Model:           s.served(ctx, result.Response.Model),
			SystemPrompt:    new(s.policy.Instructions),
			Instruction:     new(in.Instruction),
			Citations:       itemCitations(cite(text, session)),
			Approval:        approval,
		},
	}, []byte(text))
	if err != nil {
		return "", "", fmt.Errorf("save the analysis: %w", err)
	}
	return item.ID, text, nil
}

func (a *Answer) finish(ctx context.Context, c *child, itemID, text string, err error) []protocol.Item {
	status := ChildFinished
	if err != nil {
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
