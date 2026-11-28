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
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

// The names of the events an answer's stream carries, in the order
// [Answer.Run] sends them: message_started, then, for each model call,
// its text_delta events and each tool call's tool_call and tool_result,
// then its turn_committed, and last one done or error.
const (
	EventMessageStarted = "message_started"
	EventTextDelta      = "text_delta"
	EventToolCall       = "tool_call"
	EventToolResult     = "tool_result"
	EventTurnCommitted  = "turn_committed"
	EventDone           = "done"
	EventError          = "error"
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

// MessageStarted is a message_started event's data: the text of the
// person's message the answer takes.
type MessageStarted struct {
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
// from 1, and the turn's citations, empty when its text cites nothing.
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
)

// Answer is one answer to a person's message in a session, holding the
// session's lease from [Service.Begin] until [Answer.Run] ends or
// [Answer.Release] releases it.
type Answer struct {
	service   *Service
	contextID string
	session   string
	holder    string
	text      string
	released  bool
}

// Begin begins an answer to the person's message text in the session
// with the given id, within the context with the given id: it takes the
// session's lease for a holder it mints, until the policy's Lease from
// now, when no lease holds the session or its lease has expired. A
// malformed id or an empty text is ErrValidation; no configured agent is
// ErrNoAgent; a session that does not exist, or belongs to another
// context, ErrSessionNotFound; and a session another answer's live lease
// holds, ErrSessionBusy.
func (s *Service) Begin(ctx context.Context, contextID, id, text string) (*Answer, error) {
	if err := ids(contextID, id); err != nil {
		return nil, err
	}
	if strings.TrimSpace(text) == "" {
		return nil, fmt.Errorf("%w: the message is empty", ErrValidation)
	}
	if s.policy.Agent == nil {
		return nil, ErrNoAgent
	}
	holder := uuid.NewV7().String()
	if err := s.store.take(ctx, contextID, id, holder, s.policy.Lease); err != nil {
		return nil, err
	}
	return &Answer{service: s, contextID: contextID, session: id, holder: holder, text: text}, nil
}

// Run answers the message through the agent loop over the session's
// items and the tools bound to its context, calling emit with each event
// of the answer's stream in order. Ahead of each model call it renews the
// lease, and ahead of the first it adds the person's message, announced by
// message_started. It appends each completed model call to the session as
// one turn, emitting its ChatTurnCommitted in the same transaction, then
// sends turn_committed with the turn's citations: each handle its answer
// text cites, as [h3] or [h3, h5], that a tool's output among the
// session's items returned, in the order the text first cites it, the
// same citations the turn's event carries. It releases the lease before the last event, done
// or error, so a message sent on either is not refused as busy.
//
// It returns the answer's error after error, joined with the lease's
// release's error, if any; after done, the release's error alone. When
// ctx ends, it stops the model call or the tool running, appends no turn
// for it, releases the lease, sends nothing more, and returns ctx's
// error, wrapped.
func (a *Answer) Run(ctx context.Context, emit func(Event)) error {
	s := a.service
	prior, err := s.store.items(ctx, a.session)
	if err != nil {
		return a.end(ctx, emit, fmt.Errorf("%w: %w", errStore, err))
	}
	session := slices.Clone(prior)
	loop := agent.Loop{
		Client:       s.policy.Agent,
		Model:        s.policy.Model,
		Instructions: s.policy.Instructions,
		Tools:        s.Tools(a.contextID, prior),
		MaxCalls:     s.policy.MaxCalls,
		Before: func(ctx context.Context, call int) ([]protocol.Item, error) {
			if err := s.store.renew(ctx, a.session, a.holder, s.policy.Lease); err != nil {
				if errors.Is(err, errLeaseLost) {
					return nil, err
				}
				return nil, fmt.Errorf("%w: %w", errStore, err)
			}
			if call > 1 {
				return nil, nil
			}
			emit(Event{Name: EventMessageStarted, Data: MessageStarted{Text: a.text}})
			return []protocol.Item{protocol.Message{
				Role:    protocol.RoleUser,
				Content: []protocol.ContentPart{protocol.InputText{Text: a.text}},
			}}, nil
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
			next := append(session, turn.Items()...)
			citations, err := s.commit(ctx, a.session, turn, func(context.Context, *sqlate.Tx) ([]protocol.Item, error) {
				return next, nil
			})
			if err != nil {
				return fmt.Errorf("%w: %w", errStore, err)
			}
			session = next
			emit(Event{Name: EventTurnCommitted, Data: TurnCommitted{Call: turn.Call, Citations: citations}})
			return nil
		},
	}
	_, err = loop.Run(ctx, prior)
	return a.end(ctx, emit, err)
}

func (a *Answer) end(ctx context.Context, emit func(Event), err error) error {
	released := a.Release(ctx)
	if released != nil {
		released = fmt.Errorf("chat: release the lease: %w", released)
	}
	switch {
	case ctx.Err() != nil:
		return errors.Join(err, released)
	case err == nil:
		emit(Event{Name: EventDone, Data: Done{}})
		return released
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
	case errors.Is(err, errStore):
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

func answerText(turn agent.Turn) string {
	var text strings.Builder
	for _, item := range turn.Output {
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

func cite(turn agent.Turn, session []protocol.Item) []Citation {
	out := []Citation{}
	marks := citeMarks.FindAllStringSubmatch(answerText(turn), -1)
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
