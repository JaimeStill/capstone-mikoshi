package chat

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"fmt"
	"slices"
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
	id          string
	at          time.Time
	request     string
	calls       []decidedCall
	interrupted bool
	toMain      bool
	note        string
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
			decided[c.call] = true
			out = append(out, agent.Decision{CallID: c.call, Approve: c.decision.Decision == DecisionApprove, Note: c.decision.Note})
		}
	}
	for _, fc := range agent.Unanswered(held) {
		switch {
		case decided[fc.CallID]:
		case r != nil && r.interrupted:
			out = append(out, agent.Decision{CallID: fc.CallID, Note: r.note})
		default:
			out = append(out, agent.Decision{CallID: fc.CallID, Approve: true})
		}
	}
	return mergeDenials(out)
}

func (r *resumption) children(session string) []string {
	var out []string
	for _, c := range r.calls {
		if c.SessionID != session && !slices.Contains(out, c.SessionID) {
			out = append(out, c.SessionID)
		}
	}
	return out
}

func (r *resumption) approved(session, callID string) (*items.Approval, string) {
	if r == nil {
		return nil, ""
	}
	for _, c := range r.calls {
		if c.SessionID == session && c.call == callID && c.decision.Decision == DecisionApprove {
			return &items.Approval{DecisionID: r.id, DecidedAt: r.at, RequestID: r.request}, c.Arguments
		}
	}
	return nil, ""
}

// Resume answers a person's response to the calls the session with the
// given id, within the context with the given id, holds pending, its own
// and those of each paused child session, a sub-agent's call listed as
// the start_subagent call's id, a slash, and its own: one [Decision]
// per pending call, which names it by its interaction's id, by its call
// id, or by both. In one transaction that locks the session's row, it
// reads the pending calls, checks the decisions against them, and takes
// the session's lease for a holder it mints, until the policy's Lease
// from now, returning the [Answer] whose [Answer.Run] resumes the
// stopped answer. Run checks each approved call against
// [Service.Policy] again, so a deny added since the stop wins, runs it,
// sends each denied call {"error": "the person denied the call",
// "note": "..."}, and appends the decided calls' outputs as one turn,
// in a transaction that records each call's decision, the response's id
// minted here, the decision time, and the request's id, writes the
// allow rule of each always approval at the context of the session
// holding the call, on the tool's permission key and the call's value
// of it, or on the whole tool when the tool declares no key, and emits
// the turn's ChatTurnCommitted. A paused child session's decided calls
// are recorded in the same transaction, which marks the child decided, and
// the answer resumes the child with them as a running sub-agent of it once
// a slot is free, at once while fewer than the policy's MaxSubagents run.
// A decided call that waits for a slot is no longer pending: no response
// decides it again. The session's decided
// turn's transaction, or, when no output of the session's own is
// decided, the one that renews its lease, emits one
// ChatInteractionDecided about the session for the whole response,
// naming each call the response's transactions recorded, the session's
// own and its children's. It then answers as a message's answer does,
// stopping again at the next ask; when the session had no call of its
// own pending, the main agent waits for its resumed sub-agents' results
// before its first model call.
//
// A malformed id, a decision other than approve or deny, always on a
// denial, always on a call that names no value of its tool's permission
// key, and decisions that do not decide each pending call exactly once
// are ErrValidation. So are a decision that names no call, or two; one
// that names, by call id alone, more than one pending call; and an
// approval of a call whose call id another call in the same turn of its
// agent has, pending or already run, since the two can't be told apart
// once the turn goes on: such a call can only be denied, with every
// pending call that shares the id, each output then carrying their notes,
// a line each. After a refusal every call is still pending. No configured
// agent is ErrNoAgent; a session that does not exist, or belongs to
// another context, ErrSessionNotFound; a session holding no pending call
// ErrNothingPending; and a session whose live lease another answer holds
// ErrSessionBusy.
func (s *Service) Resume(ctx context.Context, contextID, id string, in Decisions) (*Answer, error) {
	if err := ids(contextID, id); err != nil {
		return nil, err
	}
	if s.policy.Agent == nil {
		return nil, ErrNoAgent
	}
	for _, d := range in.Decisions {
		switch {
		case d.ID == "" && d.CallID == "":
			return nil, fmt.Errorf("%w: a decision names no call by id or call_id", ErrValidation)
		case d.Decision != DecisionApprove && d.Decision != DecisionDeny:
			return nil, fmt.Errorf("%w: call %q: the decision must be approve or deny", ErrValidation, cmp.Or(d.CallID, d.ID))
		case d.Always && d.Decision == DecisionDeny:
			return nil, fmt.Errorf("%w: call %q: always applies to an approval only", ErrValidation, cmp.Or(d.CallID, d.ID))
		}
	}
	keys := map[string]string{}
	for _, t := range s.Tools(contextID, id, nil) {
		keys[t.Name] = t.Key
	}
	r := newResumption(ctx)
	holder := uuid.NewV7().String()
	err := s.store.open(ctx, contextID, id, holder, s.policy.Lease, func(pending []pendingCall, stopped func(string) ([]Turn, error)) error {
		calls, err := matchDecisions(pending, in.Decisions, keys, stopped)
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
	r.interrupted, r.note = true, note
	for _, p := range pending {
		r.calls = append(r.calls, decidedCall{pendingCall: p, decision: Decision{ID: p.ID, CallID: p.CallID, Decision: DecisionDeny, Note: note}})
	}
	return r
}

func matchDecisions(pending []pendingCall, decisions []Decision, keys map[string]string, stopped func(session string) ([]Turn, error)) ([]decidedCall, error) {
	byID := make(map[string]Decision, len(decisions))
	for _, d := range decisions {
		p, err := decidedBy(pending, d)
		if err != nil {
			return nil, err
		}
		if _, ok := byID[p.ID]; ok {
			return nil, fmt.Errorf("%w: call %q is decided twice", ErrValidation, label(pending, p))
		}
		byID[p.ID] = d
	}
	if err := inseparable(pending, byID, stopped); err != nil {
		return nil, err
	}
	var undecided []string
	out := make([]decidedCall, 0, len(pending))
	for _, p := range pending {
		d, ok := byID[p.ID]
		if !ok {
			undecided = append(undecided, label(pending, p))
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
	if len(undecided) > 0 {
		return nil, fmt.Errorf("%w: calls %s are undecided", ErrValidation, strings.Join(undecided, ", "))
	}
	return out, nil
}

func decidedBy(pending []pendingCall, d Decision) (pendingCall, error) {
	if d.ID != "" {
		at := slices.IndexFunc(pending, func(p pendingCall) bool { return p.ID == d.ID })
		switch {
		case at < 0:
			return pendingCall{}, fmt.Errorf("%w: call %q is not pending", ErrValidation, d.ID)
		case d.CallID != "" && d.CallID != pending[at].CallID:
			return pendingCall{}, fmt.Errorf("%w: id %q and call_id %q name different calls", ErrValidation, d.ID, d.CallID)
		}
		return pending[at], nil
	}
	named := sharing(pending, d.CallID)
	switch len(named) {
	case 0:
		return pendingCall{}, fmt.Errorf("%w: call %q is not pending", ErrValidation, d.CallID)
	case 1:
		return named[0], nil
	}
	return pendingCall{}, fmt.Errorf("%w: %d pending calls share the call_id %q; decide each by its id", ErrValidation, len(named), d.CallID)
}

func inseparable(pending []pendingCall, decided map[string]Decision, stopped func(session string) ([]Turn, error)) error {
	turns := map[string][]Turn{}
	for _, p := range pending {
		if decided[p.ID].Decision != DecisionApprove {
			continue
		}
		if _, ok := turns[p.SessionID]; !ok {
			read, err := stopped(p.SessionID)
			if err != nil {
				return err
			}
			turns[p.SessionID] = read
		}
		if callsInTurn(turns[p.SessionID], p.call) > 1 {
			return fmt.Errorf("%w: call %q can't be approved, because another call in its agent's turn has the same call_id, %q; deny it by its id", ErrValidation, p.ID, p.CallID)
		}
	}
	return nil
}

func callsInTurn(turns []Turn, callID string) int {
	for _, t := range slices.Backward(turns) {
		n := 0
		for _, item := range t.Items {
			if fc, ok := item.(protocol.FunctionCall); ok && fc.CallID == callID {
				n++
			}
		}
		if n > 0 {
			return n
		}
	}
	return 0
}

func sharing(pending []pendingCall, callID string) []pendingCall {
	var out []pendingCall
	for _, p := range pending {
		if p.CallID == callID {
			out = append(out, p)
		}
	}
	return out
}

func label(pending []pendingCall, p pendingCall) string {
	if len(sharing(pending, p.CallID)) > 1 {
		return p.ID
	}
	return p.CallID
}

func mergeDenials(decisions []agent.Decision) []agent.Decision {
	var out []agent.Decision
	notes := map[string][]string{}
	for _, d := range decisions {
		at := slices.IndexFunc(out, func(o agent.Decision) bool { return o.CallID == d.CallID && !o.Approve && !d.Approve })
		if at < 0 {
			out = append(out, d)
			at = len(out) - 1
		}
		if d.Approve || d.Note == "" || slices.Contains(notes[d.CallID], d.Note) {
			continue
		}
		notes[d.CallID] = append(notes[d.CallID], d.Note)
		out[at].Note = strings.Join(notes[d.CallID], "\n")
	}
	return out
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

func (s *Service) record(ctx context.Context, tx *sqlate.Tx, session string, r *resumption) ([]DecidedCall, error) {
	var calls []DecidedCall
	for _, c := range r.calls {
		if c.SessionID != session {
			continue
		}
		d := DecidedCall{InteractionID: c.ID, Tool: c.Name, Decision: c.decision.Decision}
		if c.rule != nil {
			added, err := s.store.insertRuleIn(ctx, tx, c.ContextID, *c.rule)
			if err != nil {
				return nil, err
			}
			d.RuleID = added.ID
		}
		if err := s.store.decideIn(ctx, tx, session, r, d, c.decision.Note); err != nil {
			return nil, err
		}
		calls = append(calls, d)
	}
	return calls, nil
}

func (s *Service) recordAll(ctx context.Context, tx *sqlate.Tx, q *event.Queue, session string, r *resumption) error {
	own, err := s.record(ctx, tx, session, r)
	if err != nil {
		return err
	}
	for _, child := range r.children(session) {
		calls, err := s.record(ctx, tx, child, r)
		if err != nil {
			return err
		}
		if err := s.store.deferIn(ctx, tx, session, child, r.id); err != nil {
			return err
		}
		own = append(own, calls...)
	}
	byID := make(map[string]DecidedCall, len(own))
	for _, d := range own {
		byID[d.InteractionID] = d
	}
	var calls []DecidedCall
	for _, c := range r.calls {
		if d, ok := byID[c.ID]; ok {
			calls = append(calls, d)
		}
	}
	if len(calls) > 0 {
		raiseDecided(ctx, q, session, r.id, calls)
	}
	return nil
}
