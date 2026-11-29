package chat

import (
	"context"
	"encoding/json/jsontext"
	"fmt"
	"strings"
	"uuid"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

type resumption struct {
	id      string
	request string
	calls   []decidedCall
}

type decidedCall struct {
	interaction Interaction
	decision    Decision
	rule        *CreateRule
}

func (r *resumption) decisions() []agent.Decision {
	out := make([]agent.Decision, len(r.calls))
	for i, c := range r.calls {
		out[i] = agent.Decision{CallID: c.interaction.CallID, Approve: c.decision.Decision == DecisionApprove, Note: c.decision.Note}
	}
	return out
}

// Resume answers a person's response to the calls the session with the
// given id, within the context with the given id, holds pending: one
// [Decision] per pending call. In one transaction that locks the session's
// row, it reads the pending calls, checks the decisions against them, and
// takes the session's lease for a holder it mints, until the policy's
// Lease from now, returning the [Answer] whose [Answer.Run] resumes the
// stopped answer. Run checks each approved call against [Service.Policy]
// again, so a deny added since the stop wins, runs it, sends each denied
// call {"error": "the person denied the call", "note": "..."}, and appends
// the decided calls' outputs as one turn, in a transaction that records
// each call's decision, the response's id minted here, the decision time,
// and the request's id, writes the allow rule of each always approval at
// the session's context, on the tool's permission key and the call's
// value of it, or on the whole tool when the tool declares no key, and
// emits one ChatInteractionDecided and the turn's ChatTurnCommitted. It
// then answers as a message's answer does, stopping again at the next
// ask.
//
// A malformed id, a decision other than approve or deny, always on a
// denial, always on a call that names no value of its tool's permission
// key, and decisions that do not decide each pending call exactly once
// are ErrValidation; no configured agent is ErrNoAgent; a session that does
// not exist, or belongs to another context, ErrSessionNotFound; a session
// holding no pending call ErrNothingPending; and a session whose live
// lease another answer holds ErrSessionBusy.
func (s *Service) Resume(ctx context.Context, contextID, id string, in Decisions) (*Answer, error) {
	if err := ids(contextID, id); err != nil {
		return nil, err
	}
	if s.policy.Agent == nil {
		return nil, ErrNoAgent
	}
	for _, d := range in.Decisions {
		switch {
		case d.CallID == "":
			return nil, fmt.Errorf("%w: a decision names no call_id", ErrValidation)
		case d.Decision != DecisionApprove && d.Decision != DecisionDeny:
			return nil, fmt.Errorf("%w: call %q: the decision must be approve or deny", ErrValidation, d.CallID)
		case d.Always && d.Decision == DecisionDeny:
			return nil, fmt.Errorf("%w: call %q: always applies to an approval only", ErrValidation, d.CallID)
		}
	}
	keys := map[string]string{}
	for _, t := range s.Tools(contextID, id, nil) {
		keys[t.Name] = t.Key
	}
	r := newResumption(ctx)
	holder := uuid.NewV7().String()
	err := s.store.open(ctx, contextID, id, holder, s.policy.Lease, func(pending []Interaction) error {
		calls, err := matchDecisions(pending, in.Decisions, keys)
		r.calls = calls
		return err
	})
	if err != nil {
		return nil, err
	}
	return &Answer{service: s, contextID: contextID, session: id, holder: holder, resume: r}, nil
}

func newResumption(ctx context.Context) *resumption {
	r := &resumption{id: uuid.NewV7().String()}
	if rid, ok := web.RequestIDFrom(ctx); ok {
		r.request = rid
	}
	return r
}

func denial(ctx context.Context, pending []Interaction, note string) *resumption {
	r := newResumption(ctx)
	for _, p := range pending {
		r.calls = append(r.calls, decidedCall{interaction: p, decision: Decision{CallID: p.CallID, Decision: DecisionDeny, Note: note}})
	}
	return r
}

func matchDecisions(pending []Interaction, decisions []Decision, keys map[string]string) ([]decidedCall, error) {
	byCall := make(map[string]Decision, len(decisions))
	for _, d := range decisions {
		if _, ok := byCall[d.CallID]; ok {
			return nil, fmt.Errorf("%w: call %q is decided twice", ErrValidation, d.CallID)
		}
		byCall[d.CallID] = d
	}
	open := make(map[string]bool, len(pending))
	var undecided []string
	out := make([]decidedCall, 0, len(pending))
	for _, p := range pending {
		open[p.CallID] = true
		d, ok := byCall[p.CallID]
		if !ok {
			undecided = append(undecided, p.CallID)
			continue
		}
		c := decidedCall{interaction: p, decision: d}
		if d.Always {
			rule, err := always(p, keys[p.Name])
			if err != nil {
				return nil, err
			}
			c.rule = &rule
		}
		out = append(out, c)
	}
	for _, d := range decisions {
		if !open[d.CallID] {
			return nil, fmt.Errorf("%w: call %q is not pending", ErrValidation, d.CallID)
		}
	}
	if len(undecided) > 0 {
		return nil, fmt.Errorf("%w: calls %s are undecided", ErrValidation, strings.Join(undecided, ", "))
	}
	return out, nil
}

func always(p Interaction, key string) (CreateRule, error) {
	if key == "" {
		return CreateRule{Tool: p.Name, Effect: agent.Allow}, nil
	}
	value, ok := agent.Call{Tool: p.Name, Key: key, Arguments: jsontext.Value(p.Arguments)}.Value(key)
	if !ok {
		return CreateRule{}, fmt.Errorf("%w: call %q names no %s, its tool's permission key, for always to allow", ErrValidation, p.CallID, key)
	}
	return CreateRule{Tool: p.Name, Argument: key, Values: []string{value}, Effect: agent.Allow}, nil
}

func (s *Service) record(ctx context.Context, tx *sqlate.Tx, q *event.Queue, contextID, session string, r *resumption) error {
	calls := make([]DecidedCall, len(r.calls))
	for i, c := range r.calls {
		d := DecidedCall{InteractionID: c.interaction.ID, Tool: c.interaction.Name, Decision: c.decision.Decision}
		if c.rule != nil {
			added, err := s.store.insertRuleIn(ctx, tx, contextID, *c.rule)
			if err != nil {
				return err
			}
			d.RuleID = added.ID
		}
		if err := s.store.decideIn(ctx, tx, session, r.id, r.request, d, c.decision.Note); err != nil {
			return err
		}
		calls[i] = d
	}
	raiseDecided(ctx, q, session, r.id, calls)
	return nil
}
