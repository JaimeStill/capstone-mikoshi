package chat

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"uuid"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

// The names of the events an answer's stream carries, in the order
// [Answer.Run] sends them: for a resumed answer, first a tool_result for
// each decided call and the decided calls' turn_committed; for each model
// call, a message_started for each person's message added ahead of it,
// its text_delta events and each tool call's tool_call and, unless the
// call asks for a person's decision, its tool_result, then its
// turn_committed; and last one of done, interaction_required, or error.
const (
	EventMessageStarted      = "message_started"
	EventTextDelta           = "text_delta"
	EventToolCall            = "tool_call"
	EventToolResult          = "tool_result"
	EventTurnCommitted       = "turn_committed"
	EventDone                = "done"
	EventInteractionRequired = "interaction_required"
	EventError               = "error"
)

// Reason is the machine-readable reason an answer's error event carries.
type Reason string

// The reasons an answer ends with an error event: the answer made its
// most model calls and the last still called tools; a model call failed;
// another answer took the session's lease after this one's expired; the
// service is shutting down; or the session's store failed.
const (
	ReasonMaxCalls   Reason = "max_calls"
	ReasonModelError Reason = "model_error"
	ReasonLeaseLost  Reason = "lease_lost"
	ReasonShutdown   Reason = "shutdown"
	ReasonInternal   Reason = "internal"
)

// Event is one event of an answer's stream: its name, one of the Event
// constants, and its data, which encodes as the event's JSON data:
// [MessageStarted], [TextDelta], [ToolCall], [ToolResult],
// [TurnCommitted], [Done], or [Failure].
type Event struct {
	Name string
	Data any
}

// MessageStarted is a message_started event's data: the id and the text
// of a person's message the answer takes, the id the one its queuing
// minted.
type MessageStarted struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

// TextDelta is a text_delta event's data: the text the model's answer
// appends.
type TextDelta struct {
	Delta string `json:"delta"`
}

// ToolCall is a tool_call event's data: the call's id, the tool's name,
// and its arguments, the JSON text the model wrote, sent before the tool
// runs.
type ToolCall struct {
	CallID    string `json:"call_id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

// ToolResult is a tool_result event's data: the call's id, the tool's
// name, and the output the model reads, a tool's JSON or an error,
// {"error": "..."}.
type ToolResult struct {
	CallID string `json:"call_id"`
	Name   string `json:"name"`
	Output string `json:"output"`
}

// TurnCommitted is a turn_committed event's data, sent once a model
// call's turn is appended to the session: the call's place in the answer,
// from 1, or 0 for a resumed answer's decided calls, and the turn's
// citations, empty when its text cites nothing.
type TurnCommitted struct {
	Call      int        `json:"call"`
	Citations []Citation `json:"citations"`
}

// Citation is one handle a turn's answer text cites, as [h3], with the
// occurrences the session's search or read tool returned it for: each the
// item, its source kind, the chunk's key, and its span.
type Citation struct {
	Handle      string              `json:"handle"`
	Occurrences []search.Occurrence `json:"occurrences"`
}

// Done is a done event's data, an empty object: the answer ended with a
// model call that called no tools.
type Done struct{}

// InteractionRequired is an interaction_required event's data: the
// calls the answer stopped for, each pending a person's decision, in the
// order the model made them.
type InteractionRequired struct {
	Interactions []Interaction `json:"interactions"`
}

// Failure is an error event's data: the reason the answer ended and a
// message for a person.
type Failure struct {
	Reason  Reason `json:"reason"`
	Message string `json:"message"`
}

var (
	errStore     = errors.New("chat: the session store failed")
	citeMarks    = regexp.MustCompile(`\[\s*(h\d+(?:\s*,\s*h\d+)*)\s*\]`)
	releaseAfter = 5 * time.Second
	lookupAfter  = 5 * time.Second
)

// Answer is the answer to a person's message in a session, and to the
// messages queued to the session while it runs, holding the session's
// lease from [Service.Begin] until [Answer.Run] ends or [Answer.Release]
// releases it.
type Answer struct {
	service   *Service
	contextID string
	session   string
	holder    string
	released  bool
	resume    *resumption
	decided   *resumption
	waiting   []Interaction
}

// Begin sends the person's message to the session with the given id,
// within the context with the given id, queuing its text, and whether it
// interrupts, on the session in one transaction that locks the session's
// row. When no lease holds the session, or its lease has expired, and the
// session holds no call pending a person's decision, it takes the lease
// for a holder it mints, until the policy's Lease from now, and returns
// the [Answer] that takes the message, behind any message an earlier
// answer left queued. While another answer's live lease holds the
// session, it returns the message as queued, for that answer to take: a
// plain message once the answer settles, an interrupting one ahead of the
// answer's next model call. While the session holds calls pending a
// person's decision, it returns a plain message as queued, for the
// resumed answer to take once it settles; an interrupting one takes the
// lease, unless another answer's live lease holds the session, and
// returns the [Answer] whose [Answer.Run] denies each pending call, the
// session's own and its child sessions', with the message's text as the
// note, then answers the message. It denies with the same note each bound
// analysis call that waits on a child, so the child is not resumed, saves
// no analysis, and keeps its turns as they are: the bound call's denial
// is its output in the decided turn, whose transaction records every
// decision, the children's among them, and emits one
// ChatInteractionDecided naming each denied call that was pending. A
// malformed id or an empty text is ErrValidation; no
// configured agent is ErrNoAgent; and a session that does not exist, or
// belongs to another context, ErrSessionNotFound.
func (s *Service) Begin(ctx context.Context, contextID, id string, in SendMessage) (*Answer, *QueuedMessage, error) {
	if err := ids(contextID, id); err != nil {
		return nil, nil, err
	}
	if strings.TrimSpace(in.Text) == "" {
		return nil, nil, fmt.Errorf("%w: the message is empty", ErrValidation)
	}
	if s.policy.Agent == nil {
		return nil, nil, ErrNoAgent
	}
	holder := uuid.NewV7().String()
	r, err := s.store.send(ctx, contextID, id, holder, in, s.policy.Lease)
	if err != nil {
		return nil, nil, err
	}
	if !r.took {
		return nil, &r.message, nil
	}
	a := &Answer{service: s, contextID: contextID, session: id, holder: holder}
	if len(r.pending) > 0 {
		a.resume = denial(ctx, r.pending, in.Text)
	}
	return a, nil, nil
}

// Run answers the session's queued messages through the agent loop over
// the session's items and the tools bound to its context, each tool call
// decided by [Service.Policy] for the session's context, calling emit
// with each event of the answer's stream in order. Ahead of each model
// call it renews the lease and takes messages queued to the session, in
// the order they arrived: ahead of the first call of an answer to
// messages, every queued message, the message [Service.Begin] queued
// among them; ahead of any other call, and each call of a resumed answer,
// only the interrupting ones, so a plain message waits for the answer to
// settle, while the model call or tool in flight finishes before an
// interrupting one is taken. It marks the messages it takes with its
// holder so the session read leaves them out while it holds the lease,
// and adds them to the call's input after the previous call's tool
// outputs, announcing each with message_started. It appends each
// completed model call to the session as one turn, the messages it took
// in the turn's input, in a transaction that renews the lease, deletes
// those messages from the queue, and emits the turn's ChatTurnCommitted,
// so a message is delivered once, whichever replica holds the lease, and
// a call that does not commit leaves the messages it took queued; a
// holder that lost the lease ends with lease_lost. It then sends
// turn_committed with the turn's citations: each handle its answer text
// cites, as [h3] or [h3, h5], that a tool's output among the session's
// items returned, in the order the text first cites it, the same
// citations the turn's event carries.
//
// When a model call answers with no tool calls, the answer settles: Run
// renews the lease and reads the queue in one transaction, and when
// messages are still queued, answers them with a further run of the
// loop, its calls numbered from 1 again, on the same stream; otherwise it
// releases the lease in that transaction and sends done, so a message
// sent after it is not queued behind a released lease but takes the lease
// itself. On an error it releases the lease, leaving the queue, the
// messages its unfinished call took still in it, to the session's next
// answer, and sends error last.
//
// When a model call's tool calls include one the policy asks a person to
// decide, or a bound analysis whose sub-agent stopped at an ask of its
// own, its other calls run, and its turn is appended with each pending
// call stored, as an [Interaction] with an id minted for it, in the
// turn's transaction, the bound analysis's call without an output; Run
// then releases the lease and sends interaction_required with the pending
// calls, the session's own and then its sub-agents', so the session waits,
// on no replica, for [Service.Resume] or an interrupting message. An
// answer from [Service.Resume] runs a bound analysis waiting on its
// sub-agent again, which resumes the sub-agent with the decisions on its
// calls; one from an interrupting message denies it instead. An answer
// from [Service.Resume], or from [Service.Begin] for an interrupting
// message that denies the pending calls, first sends a tool_result for
// each decided call and appends their outputs as one turn, numbered 0 on
// the stream, whose transaction records the decisions, then answers on as
// a message's answer does, taking only interrupting messages until it
// settles.
//
// It returns the answer's error after error, joined with the lease's
// release's error, if any; after done or interaction_required, nil, or
// the release's error. When ctx ends, it stops the model call or the tool
// running, appends no turn for it, releases the lease, sends nothing
// more, and returns ctx's error, wrapped.
func (a *Answer) Run(ctx context.Context, emit func(Event)) error {
	s := a.service
	prior, err := s.store.items(ctx, a.session)
	if err != nil {
		return a.end(ctx, emit, fmt.Errorf("%w: %w", errStore, err))
	}
	session := slices.Clone(prior)
	var (
		taken   []QueuedMessage
		stopped []Interaction
		plain   bool
	)
	resumed := a.resume
	a.resume = nil
	loop := agent.Loop{
		Client:       s.policy.Agent,
		Model:        s.policy.Model,
		Instructions: s.policy.Instructions,
		Tools:        s.bind(a.contextID, a.session, prior, a).tools(),
		Policy:       s.Policy(a.contextID),
		MaxCalls:     s.policy.MaxCalls,
		Before: func(ctx context.Context, call int) ([]protocol.Item, error) {
			queued, err := s.store.take(ctx, a.session, a.holder, s.policy.Lease, plain && call == 1)
			if err != nil {
				if errors.Is(err, errLeaseLost) {
					return nil, err
				}
				return nil, fmt.Errorf("%w: %w", errStore, err)
			}
			taken = queued
			items := make([]protocol.Item, 0, len(taken))
			for _, m := range taken {
				emit(Event{Name: EventMessageStarted, Data: MessageStarted{ID: m.ID, Text: m.Text}})
				items = append(items, protocol.Message{
					Role:    protocol.RoleUser,
					Content: []protocol.ContentPart{protocol.InputText{Text: m.Text}},
				})
			}
			return items, nil
		},
		OnEvent: func(e protocol.Event) {
			if d, ok := e.(protocol.OutputTextDelta); ok {
				emit(Event{Name: EventTextDelta, Data: TextDelta{Delta: d.Delta}})
			}
		},
		OnToolCall: func(fc protocol.FunctionCall) {
			emit(Event{Name: EventToolCall, Data: ToolCall{CallID: fc.CallID, Name: fc.Name, Arguments: fc.Arguments}})
		},
		OnToolResult: func(fc protocol.FunctionCall, out protocol.FunctionCallOutput) {
			emit(Event{Name: EventToolResult, Data: ToolResult{CallID: fc.CallID, Name: fc.Name, Output: out.Output}})
		},
		OnTurn: func(ctx context.Context, turn agent.Turn) error {
			if turn.Call == 0 {
				a.decided = nil
			}
			next := append(session, turn.Items()...)
			pending := interactions(turn)
			waiting := a.waiting
			a.waiting = nil
			decided := resumed
			if turn.Call != 0 {
				decided = nil
			}
			if turn.Call == 0 && len(turn.ToolOutputs) == 0 {
				if err := s.holdDecided(ctx, a, decided); err != nil {
					if errors.Is(err, errLeaseLost) {
						return err
					}
					return fmt.Errorf("%w: %w", errStore, err)
				}
				stopped = waiting
				resumed = nil
				return nil
			}
			hold := func(ctx context.Context, tx *sqlate.Tx, q *event.Queue) error {
				if err := s.store.takeIn(ctx, tx, a.session, a.holder, s.policy.Lease, taken); err != nil {
					return err
				}
				if decided != nil {
					return s.recordAll(ctx, tx, q, a.session, decided)
				}
				return nil
			}
			citations, err := s.commit(ctx, a.session, turn, pending, hold, func(context.Context, *sqlate.Tx) ([]protocol.Item, error) {
				return next, nil
			}, true)
			if errors.Is(err, errLeaseLost) {
				return err
			}
			if err != nil {
				return fmt.Errorf("%w: %w", errStore, err)
			}
			session = next
			stopped = append(pending, waiting...)
			if decided != nil {
				resumed = nil
			}
			emit(Event{Name: EventTurnCommitted, Data: TurnCommitted{Call: turn.Call, Citations: citations}})
			return nil
		},
	}
	for {
		var (
			result agent.Result
			err    error
		)
		plain = resumed == nil
		if resumed != nil {
			a.decided = resumed
			result, err = loop.Resume(ctx, session, resumed.decisions(a.session, session))
			a.decided = nil
		} else {
			result, err = loop.Run(ctx, session)
		}
		if err != nil {
			return a.end(ctx, emit, err)
		}
		if len(result.Pending) > 0 || len(result.Suspended) > 0 {
			return a.stop(ctx, emit, stopped)
		}
		released, err := s.store.settle(ctx, a.session, a.holder, s.policy.Lease)
		if err != nil {
			if !errors.Is(err, errLeaseLost) {
				err = fmt.Errorf("%w: %w", errStore, err)
			}
			return a.end(ctx, emit, err)
		}
		if released {
			a.released = true
			emit(Event{Name: EventDone, Data: Done{}})
			return nil
		}
	}
}

func (s *Service) holdDecided(ctx context.Context, a *Answer, decided *resumption) error {
	_, err := s.store.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (struct{}, error) {
		if err := s.store.holdIn(ctx, tx, a.session, a.holder, s.policy.Lease); err != nil {
			return struct{}{}, err
		}
		if decided == nil {
			return struct{}{}, nil
		}
		return struct{}{}, s.recordAll(ctx, tx, q, a.session, decided)
	}), nil)
	return err
}

func (a *Answer) stop(ctx context.Context, emit func(Event), pending []Interaction) error {
	err := a.Release(ctx)
	if ctx.Err() != nil {
		return errors.Join(fmt.Errorf("chat: the answer stopped for a decision: %w", ctx.Err()), err)
	}
	emit(Event{Name: EventInteractionRequired, Data: InteractionRequired{Interactions: pending}})
	if err != nil {
		return fmt.Errorf("chat: release the lease: %w", err)
	}
	return nil
}

func (a *Answer) end(ctx context.Context, emit func(Event), err error) error {
	released := a.Release(ctx)
	if released != nil {
		released = fmt.Errorf("chat: release the lease: %w", released)
	}
	if ctx.Err() != nil {
		return errors.Join(err, released)
	}
	emit(Event{Name: EventError, Data: failure(err, a.service.policy.MaxCalls)})
	return errors.Join(err, released)
}

func failure(err error, maxCalls int) Failure {
	switch {
	case errors.Is(err, agent.ErrMaxCalls):
		return Failure{Reason: ReasonMaxCalls, Message: fmt.Sprintf("the answer made its most model calls, %d, and still called tools", maxCalls)}
	case errors.Is(err, errLeaseLost):
		return Failure{Reason: ReasonLeaseLost, Message: "another answer took the session's lease"}
	case errors.Is(err, errStore), errors.Is(err, agent.ErrPending), errors.Is(err, agent.ErrNothingPending), errors.Is(err, agent.ErrDecisions):
		return Failure{Reason: ReasonInternal, Message: "the session could not be read or written"}
	}
	return Failure{Reason: ReasonModelError, Message: "the model call failed"}
}

// Release releases the session's lease, if the answer still holds it,
// against a context of its own that ctx's cancellation does not reach,
// bounded at a few seconds, so an answer whose request has ended still
// releases it. Releasing a released lease does nothing.
func (a *Answer) Release(ctx context.Context) error {
	if a.released {
		return nil
	}
	a.released = true
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), releaseAfter)
	defer cancel()
	return a.service.store.release(ctx, a.session, a.holder)
}

func answerText(output []protocol.Item) string {
	var text strings.Builder
	for _, item := range output {
		m, ok := item.(protocol.Message)
		if !ok {
			continue
		}
		for _, part := range m.Content {
			if t, ok := part.(protocol.OutputText); ok {
				text.WriteString(t.Text)
			}
		}
	}
	return text.String()
}

func cite(text string, session []protocol.Item) []Citation {
	out := []Citation{}
	marks := citeMarks.FindAllStringSubmatch(text, -1)
	if len(marks) == 0 {
		return out
	}
	handles := Handles(session)
	seen := map[string]bool{}
	for _, m := range marks {
		for h := range strings.SplitSeq(m[1], ",") {
			h = strings.TrimSpace(h)
			occurrences, ok := handles[h]
			if !ok || seen[h] {
				continue
			}
			seen[h] = true
			out = append(out, Citation{Handle: h, Occurrences: occurrences})
		}
	}
	return out
}
