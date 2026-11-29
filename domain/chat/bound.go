package chat

import (
	"context"
	"database/sql"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"slices"
	"strings"
	"uuid"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const subagentDescription = `Run an analysis over another context of the tree, the target, once a person approves it, unless a rule already allows it: a sub-agent reads the target's items with search, list, and read, follows the instruction, and answers in markdown, citing what it read by handle. The answer is saved at once as an analysis item, text/markdown, under the name given, placed in the target when the target is explicit, and the output is the new item's id and its content. Name the target by its id or by its path of names from the root, such as /projects/harbor; the call shows the person the target's id.`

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

type boundOutput struct {
	ItemID  string `json:"item_id"`
	Content string `json:"content"`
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
	return b.answer.analyze(ctx, agent.CallID(ctx), a)
}

func (a *Answer) analyze(ctx context.Context, callID string, in subagentArgs) (string, error) {
	s := a.service
	approval, approved := a.decided.approved(a.session, callID)
	if approval != nil {
		if was, err := decodeSubagent(jsontext.Value(approved)); err != nil || was.Target != in.Target {
			return "", fmt.Errorf("start_subagent: the target %q names another context than the one approved; call again to ask anew", in.Target)
		}
	}
	child, err := s.store.child(ctx, a.session, callID, in.Target)
	if err != nil {
		return "", fmt.Errorf("start_subagent: start the sub-agent: %w", err)
	}
	if child.ContextID != in.Target {
		return "", fmt.Errorf("start_subagent: the target %q names another context than the sub-agent runs over; call again to ask anew", in.Target)
	}
	prior, err := s.store.items(ctx, child.ID)
	if err != nil {
		return "", fmt.Errorf("start_subagent: read the sub-agent's session: %w", err)
	}
	session := slices.Clone(prior)
	fresh := len(prior) == 0
	var stopped []Interaction
	loop := agent.Loop{
		Client:       s.policy.Agent,
		Model:        s.policy.Model,
		Instructions: s.policy.Instructions,
		Tools:        s.bind(in.Target, child.ID, prior, nil).reading(),
		Policy:       s.Policy(in.Target),
		MaxCalls:     s.policy.MaxCalls,
		Before: func(context.Context, int) ([]protocol.Item, error) {
			if !fresh {
				return nil, nil
			}
			fresh = false
			return []protocol.Item{protocol.Message{
				Role:    protocol.RoleUser,
				Content: []protocol.ContentPart{protocol.InputText{Text: in.Instruction}},
			}}, nil
		},
		OnTurn: func(ctx context.Context, turn agent.Turn) error {
			next := append(session, turn.Items()...)
			pending := interactions(turn)
			var recorded []DecidedCall
			hold := func(ctx context.Context, tx *sqlate.Tx, _ *event.Queue) error {
				if err := s.store.holdIn(ctx, tx, a.session, a.holder, s.policy.Lease); err != nil {
					return err
				}
				if turn.Call != 0 || a.decided == nil {
					return nil
				}
				var err error
				recorded, err = s.record(ctx, tx, child.ID, a.decided)
				return err
			}
			if _, err := s.commit(ctx, child.ID, turn, pending, hold, func(context.Context, *sqlate.Tx) ([]protocol.Item, error) {
				return next, nil
			}, false); err != nil {
				return err
			}
			if a.decided != nil {
				a.decided.recorded = append(a.decided.recorded, recorded...)
			}
			session = next
			stopped = pending
			return nil
		},
	}
	var result agent.Result
	if len(agent.Unanswered(prior)) > 0 {
		result, err = loop.Resume(ctx, prior, a.decided.decisions(child.ID, nil))
	} else {
		result, err = loop.Run(ctx, prior)
	}
	if err != nil {
		return "", fmt.Errorf("start_subagent: the sub-agent failed: %w", err)
	}
	if len(result.Pending) > 0 {
		for _, p := range stopped {
			p.CallID = childCall(callID, p.CallID)
			a.waiting = append(a.waiting, p)
		}
		return "", agent.ErrSuspend
	}
	text := answerText(result.Response.Output)
	if strings.TrimSpace(text) == "" {
		return "", errors.New("start_subagent: the sub-agent answered with no text")
	}
	if approval == nil {
		if approval, err = s.store.approval(ctx, a.session, callID); err != nil {
			return "", fmt.Errorf("start_subagent: read the approval: %w", err)
		}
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
		return "", fmt.Errorf("start_subagent: save the analysis: %w", err)
	}
	return encode(boundOutput{ItemID: item.ID, Content: text})
}
