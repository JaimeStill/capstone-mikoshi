package chat

import (
	"context"
	"encoding/json/jsontext"
	"fmt"
	"strings"
	"time"
	"uuid"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

type resumption struct {
	id      string
	at      time.Time
	request string
	calls   []decidedCall
}

type decidedCall struct {
	pendingCall
	decision Decision
	rule     *CreateRule
}

func (r *resumption) decisions(session string, held []protocol.Item) []agent.Decision {
	var out []agent.Decision
	decided := map[string]bool{}
	if r != nil {
		for _, c := range r.calls {
			if c.SessionID != session {
				continue
			}
			decided[c.CallID] = true
			out = append(out, agent.Decision{CallID: c.CallID, Approve: c.decision.Decision == DecisionApprove, Note: c.decision.Note})
		}
	}
	for _, fc := range unanswered(held) {
		if !decided[fc.CallID] {
			out = append(out, agent.Decision{CallID: fc.CallID, Approve: true})
		}
	}
	return out
}

func (r *resumption) approved(session, callID string) (*items.Approval, string) {
	if r == nil {
		return nil, ""
	}
	for _, c := range r.calls {
		if c.SessionID == session && c.CallID == callID && c.decision.Decision == DecisionApprove {
			return &items.Approval{DecisionID: r.id, DecidedAt: r.at, RequestID: r.request}, c.Arguments
		}
	}
	return nil, ""
}

func unanswered(session []protocol.Item) []protocol.FunctionCall {
	answered := map[string]bool{}
	for _, item := range session {
		if o, ok := item.(protocol.FunctionCallOutput); ok {
			answered[o.CallID] = true
		}
	}
	var out []protocol.FunctionCall
	for _, item := range session {
		if fc, ok := item.(protocol.FunctionCall); ok && !answered[fc.CallID] {
			out = append(out, fc)
		}
	}
	return out
}

// Resume answers a person's response to the calls the session with the
// given id, within the context with the given id, holds pending, its own
// and those of each child session a bound analysis of it still waits on:
// one [Decision] per pending call. In one transaction that locks the session's
// row, it reads the pending calls, checks the decisions against them, and
// takes the session's lease for a holder it mints, until the policy's
// Lease from now, returning the [Answer] whose [Answer.Run] resumes the
// stopped answer. Run checks each approved call against [Service.Policy]
// again, so a deny added since the stop wins, runs it, sends each denied
// call {"error": "the person denied the call", "note": "..."}, and appends
// the decided calls' outputs as one turn, in a transaction that records
// each call's decision, the response's id minted here, the decision time,
// and the request's id, writes the allow rule of each always approval at
// the context of the session holding the call, on the tool's permission
// key and the call's value of it, or on the whole tool when the tool
// declares no key, and emits one ChatInteractionDecided and the turn's
// ChatTurnCommitted. A child session's decided calls are recorded the same
// way in the child's own decided turn, when its parent's waiting call
// resumes it, with a ChatInteractionDecided about the parent session. It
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
	err := s.store.open(ctx, contextID, id, holder, s.policy.Lease, func(pending []pendingCall) error {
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
	r := &resumption{id: uuid.NewV7().String(), at: time.Now().UTC().Truncate(time.Microsecond)}
	if rid, ok := web.RequestIDFrom(ctx); ok {
		r.request = rid
	}
	return r
}

func denial(ctx context.Context, pending []pendingCall, note string) *resumption {
	r := newResumption(ctx)
	for _, p := range pending {
		r.calls = append(r.calls, decidedCall{pendingCall: p, decision: Decision{CallID: p.CallID, Decision: DecisionDeny, Note: note}})
	}
	return r
}

func matchDecisions(pending []pendingCall, decisions []Decision, keys map[string]string) ([]decidedCall, error) {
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
		c := decidedCall{pendingCall: p, decision: d}
		if d.Always {
			rule, err := always(p.Interaction, keys[p.Name])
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

func (s *Service) record(ctx context.Context, tx *sqlate.Tx, q *event.Queue, session, subject string, r *resumption) error {
	var calls []DecidedCall
	for _, c := range r.calls {
		if c.SessionID != session {
			continue
		}
		d := DecidedCall{InteractionID: c.ID, Tool: c.Name, Decision: c.decision.Decision}
		if c.rule != nil {
			added, err := s.store.insertRuleIn(ctx, tx, c.ContextID, *c.rule)
			if err != nil {
				return err
			}
			d.RuleID = added.ID
		}
		if err := s.store.decideIn(ctx, tx, session, r, d, c.decision.Note); err != nil {
			return err
		}
		calls = append(calls, d)
	}
	if len(calls) > 0 {
		raiseDecided(ctx, q, subject, r.id, calls)
	}
	return nil
}
