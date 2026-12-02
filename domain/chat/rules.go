package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"
	"uuid"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

// Rules returns the rules of the context with the given id: those
// attached to it, and, as Inherited, those attached to its ancestors, each
// naming the context it is attached to, read by one walk of the context's
// path to the root, the walk [Service.Policy] decides a call by. A
// malformed id is ErrValidation and an unknown context ErrContextNotFound.
func (s *Service) Rules(ctx context.Context, contextID string) (ContextRules, error) {
	if _, err := uuid.Parse(contextID); err != nil {
		return ContextRules{}, fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	path, err := s.store.path(ctx, contextID)
	if err != nil {
		return ContextRules{}, err
	}
	if len(path) == 0 {
		return ContextRules{}, fmt.Errorf("%w: %s", ErrContextNotFound, contextID)
	}
	out := ContextRules{Rules: []Rule{}, Inherited: []Rule{}}
	for _, p := range path {
		r, ok := p.rule()
		switch {
		case !ok:
		case p.Depth == 0:
			out.Rules = append(out.Rules, r)
		default:
			out.Inherited = append(out.Inherited, r)
		}
	}
	return out, nil
}

// AddRule attaches a rule to the context with the given id, with an id the
// service mints, and returns it as the read presents it, emitting its
// ChatRuleAdded in the add's transaction. The rule's tool is one of the
// tools [Service.Tools] builds, its argument, when given, one the tool
// declares in its parameters, with at least one value, and its effect
// allow, deny, or ask; a rule without an argument applies to every call of
// its tool and takes no values. A malformed id and a rule that breaks one
// of these are ErrValidation, the reason naming the rule; an unknown
// context is ErrContextNotFound.
func (s *Service) AddRule(ctx context.Context, contextID string, in CreateRule) (Rule, error) {
	if _, err := uuid.Parse(contextID); err != nil {
		return Rule{}, fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	if err := s.validRule(in); err != nil {
		return Rule{}, err
	}
	return s.store.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (Rule, error) {
		added, err := s.store.insertRuleIn(ctx, tx, contextID, in)
		if err != nil {
			return Rule{}, err
		}
		raiseRule(ctx, q, ChatRuleAdded, added)
		return added, nil
	}), nil)
}

// RemoveRule removes the rule with the given id from the context with the
// given id, emitting its ChatRuleRemoved, the rule as it stood, in the
// removal's transaction. A malformed id is ErrValidation, and a rule that
// does not exist, or is attached to another context, ErrRuleNotFound.
func (s *Service) RemoveRule(ctx context.Context, contextID, id string) error {
	if _, err := uuid.Parse(contextID); err != nil {
		return fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	if _, err := uuid.Parse(id); err != nil {
		return fmt.Errorf("%w: rule id must be a UUID", ErrValidation)
	}
	_, err := s.store.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (struct{}, error) {
		removed, err := s.store.deleteRuleIn(ctx, tx, contextID, id)
		if err != nil {
			return struct{}{}, err
		}
		raiseRule(ctx, q, ChatRuleRemoved, removed)
		return struct{}{}, nil
	}), nil)
	return err
}

// Policy returns the policy the agent loop decides a session's tool calls
// by, for a session of the context with the given id: each decision reads
// the rules on the context's path to the root, by the walk [Service.Rules]
// reads them by, so a rule added or removed takes effect on the next call.
// Of the rules matching a call, a deny anywhere on the path wins;
// otherwise the rules of the nearest context with a matching rule decide,
// as [agent.Rules] decides: the most specific of them, a rule on an
// argument and its values more specific than a rule on every call of its
// tool, an ask among those winning over an allow; and a call no rule
// matches takes its tool's default. A failed read is an error, which ends
// the answer.
func (s *Service) Policy(contextID string) agent.Policy {
	return agent.PolicyFunc(func(ctx context.Context, call agent.Call) (agent.Effect, error) {
		path, err := s.store.path(ctx, contextID)
		if err != nil {
			return "", fmt.Errorf("%w: %w", errStore, err)
		}
		return decide(ctx, path, call)
	})
}

func decide(ctx context.Context, path []pathRule, call agent.Call) (agent.Effect, error) {
	nearest := -1
	var rules agent.Rules
	for _, p := range path {
		r, ok := p.rule()
		if !ok {
			continue
		}
		rule := agent.Rule{Tool: r.Tool, Argument: r.Argument, Values: r.Values, Effect: r.Effect}
		if !rule.Matches(call) {
			continue
		}
		if r.Effect == agent.Deny {
			return agent.Deny, nil
		}
		if nearest == -1 {
			nearest = p.Depth
		}
		if p.Depth == nearest {
			rules = append(rules, rule)
		}
	}
	return rules.Decide(ctx, call)
}

func (p pathRule) rule() (Rule, bool) {
	if p.ID == nil || p.Tool == nil || p.Effect == nil {
		return Rule{}, false
	}
	r := Rule{ID: *p.ID, ContextID: p.ContextID, Tool: *p.Tool, Values: p.Values, Effect: agent.Effect(*p.Effect)}
	if p.Argument != nil {
		r.Argument = *p.Argument
	}
	if p.CreatedAt != nil {
		r.CreatedAt = *p.CreatedAt
	}
	return r, true
}

// ToolList returns the agent's tools, the tools [Service.Tools] binds and
// a rule's add is checked against, in their order, each with its default,
// allow when the tool sets none, and its permission key.
func (s *Service) ToolList() ToolList {
	tools := s.Tools("", "", nil)
	list := ToolList{Tools: make([]ToolInfo, 0, len(tools))}
	for _, t := range tools {
		effect := t.Default
		if effect == "" {
			effect = agent.Allow
		}
		list.Tools = append(list.Tools, ToolInfo{Name: t.Name, Default: effect, Key: t.Key})
	}
	return list
}

func (s *Service) validRule(in CreateRule) error {
	tools := map[string]agent.Tool{}
	for _, t := range s.Tools("", "", nil) {
		tools[t.Name] = t
	}
	refuse := func(reason string, args ...any) error {
		return fmt.Errorf("%w: rule (tool %q, argument %q, effect %q): %s", ErrValidation, in.Tool, in.Argument, in.Effect, fmt.Sprintf(reason, args...))
	}
	t, ok := tools[in.Tool]
	if !ok {
		return refuse("unknown tool; the tools are %s", strings.Join(slices.Sorted(maps.Keys(tools)), ", "))
	}
	if !in.Effect.Valid() {
		return refuse("the effect must be allow, deny, or ask")
	}
	if in.Argument == "" {
		if len(in.Values) > 0 {
			return refuse("values are given without an argument")
		}
		return nil
	}
	var schema struct {
		Properties map[string]json.RawMessage `json:"properties"`
	}
	if err := json.Unmarshal(t.Parameters, &schema); err != nil {
		return err
	}
	if _, ok := schema.Properties[in.Argument]; !ok {
		return refuse("the tool declares no such argument; its arguments are %s", strings.Join(slices.Sorted(maps.Keys(schema.Properties)), ", "))
	}
	if len(in.Values) == 0 {
		return refuse("an argument needs at least one value")
	}
	return nil
}
