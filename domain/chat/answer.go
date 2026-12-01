package chat

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"sync"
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
// A start_subagent call that starts a sub-agent, or a relay_to_subagent
// call that resumes one, sends subagent_started before its tool_result,
// and an answer sends it for each paused sub-agent it resumes; the
// sub-agent's own text_delta, tool_call, tool_result, and turn_committed
// events, which carry its id as agent, interleave with the main agent's
// while it runs, and subagent_paused or subagent_finished follows them
// once it pauses or ends, before the stream's last event.
const (
	EventMessageStarted      = "message_started"
	EventMessageRedirected   = "message_redirected"
	EventTextDelta           = "text_delta"
	EventToolCall            = "tool_call"
	EventToolResult          = "tool_result"
	EventTurnCommitted       = "turn_committed"
	EventSubagentStarted     = "subagent_started"
	EventSubagentPaused      = "subagent_paused"
	EventSubagentFinished    = "subagent_finished"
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
// [TurnCommitted], [SubagentStarted], [SubagentPaused],
// [SubagentFinished], [MessageRedirected], [Done], [InteractionRequired],
// or [Failure].
type Event struct {
	Name string
	Data any
}

// MessageStarted is a message_started event's data: the id and the text
// of a person's message the answer takes, the id the one its queuing
// minted, and, for a message a sub-agent takes, the sub-agent's id,
// absent for the main agent's.
type MessageStarted struct {
	ID    string `json:"id"`
	Text  string `json:"text"`
	Agent string `json:"agent,omitempty"`
}

// MessageRedirected is a message_redirected event's data, sent before the
// message_started of a message sent to a sub-agent that the main agent
// takes because the sub-agent has finished, stopped, or failed: the
// sub-agent's id and its status.
type MessageRedirected struct {
	Agent  string      `json:"agent"`
	Status ChildStatus `json:"status"`
}

// TextDelta is a text_delta event's data: the text the model's answer
// appends, and, for a sub-agent's answer, the sub-agent's id, its child
// session's, absent for the main agent's.
type TextDelta struct {
	Delta string `json:"delta"`
	Agent string `json:"agent,omitempty"`
}

// ToolCall is a tool_call event's data: the call's id, the tool's name,
// and its arguments, the JSON text the model wrote, sent before the tool
// runs, and, for a sub-agent's call, the sub-agent's id.
type ToolCall struct {
	CallID    string `json:"call_id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
	Agent     string `json:"agent,omitempty"`
}

// ToolResult is a tool_result event's data: the call's id, the tool's
// name, and the output the model reads, a tool's JSON or an error,
// {"error": "..."}, and, for a sub-agent's call, the sub-agent's id.
type ToolResult struct {
	CallID string `json:"call_id"`
	Name   string `json:"name"`
	Output string `json:"output"`
	Agent  string `json:"agent,omitempty"`
}

// TurnCommitted is a turn_committed event's data, sent once a model
// call's turn is appended to the session, or to a sub-agent's child
// session: the call's place in its answer, from 1, or 0 for a resumed
// answer's decided calls; the turn's citations, empty when its text cites
// nothing; and, for a sub-agent's turn, the sub-agent's id.
type TurnCommitted struct {
	Call      int        `json:"call"`
	Citations []Citation `json:"citations"`
	Agent     string     `json:"agent,omitempty"`
}

// SubagentStarted is a subagent_started event's data, sent when a
// start_subagent call starts its sub-agent, or a relay_to_subagent call
// resumes one: the sub-agent's id, its child session's; the id of the call
// that started or resumed it; the target context's id; and the name of the
// analysis it saves.
type SubagentStarted struct {
	Agent  string `json:"agent"`
	CallID string `json:"call_id"`
	Target string `json:"target"`
	Name   string `json:"name"`
}

// SubagentPaused is a subagent_paused event's data, sent when a
// sub-agent stops at calls the policy asks a person to decide, which
// pauses it alone while the main agent and the other sub-agents go on:
// its id, and its pending calls as interaction_required lists them, each
// call id the start_subagent call's that started it, a slash, and the
// sub-agent's own, such as c1/k1.
type SubagentPaused struct {
	Agent        string        `json:"agent"`
	Interactions []Interaction `json:"interactions"`
}

// SubagentFinished is a subagent_finished event's data, sent when a
// sub-agent ends: its id, its status, finished, stopped, or failed, and,
// when it finished, the id of the analysis item it saved.
type SubagentFinished struct {
	Agent  string      `json:"agent"`
	Status ChildStatus `json:"status"`
	ItemID string      `json:"item_id,omitempty"`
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
// calls the answer stopped for, each pending a person's decision: the main
// agent's own, in the order its model made them, then each paused
// sub-agent's, in the order the sub-agents were created, each call id the
// start_subagent call's that started the sub-agent, a slash, and the
// sub-agent's own.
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
	pollAfter    = time.Second
)

const redirectNote = "(service) This message was sent to sub-agent %s, which is %s:\n\n%s"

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
	children  *children
	kept      *kept
	late      []protocol.Item
	input     []protocol.Item
	reported  string
	emit      func(Event)
	wake      chan struct{}
	watching  func()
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
// session's own and its paused child sessions', with the message's text
// as the note, resumes each paused sub-agent on its denials, as slots
// allow, so it goes on, and answers the message. One transaction records every decision,
// the children's among them, and emits one ChatInteractionDecided naming
// each denied call.
//
// A message whose To names a child session of the session is sent to
// its sub-agent and queued naming the child. While the child runs, Begin
// returns the message as queued, taking no lease, for the sub-agent to
// take at its next model call. While the child is paused, it returns a
// plain message as queued, held for the sub-agent, and an interrupting
// one denies the pending calls as above while the message stays held.
// For a child that has finished, stopped, or failed, the message is the
// main agent's, as though it named none. A message queued for the main
// agent while an answer on this replica holds the lease wakes that
// answer, so one waiting only on its sub-agents takes it at once.
//
// A malformed id or To, or an empty text, is ErrValidation; no
// configured agent is ErrNoAgent; a session that does not exist, or
// belongs to another context, ErrSessionNotFound; and a To that names no
// child of the session ErrSubagentNotFound.
func (s *Service) Begin(ctx context.Context, contextID, id string, in SendMessage) (*Answer, *QueuedMessage, error) {
	if err := ids(contextID, id); err != nil {
		return nil, nil, err
	}
	if strings.TrimSpace(in.Text) == "" {
		return nil, nil, fmt.Errorf("%w: the message is empty", ErrValidation)
	}
	if in.To != "" {
		to, err := uuid.Parse(in.To)
		if err != nil {
			return nil, nil, fmt.Errorf("%w: to must be a sub-agent's id, a UUID", ErrValidation)
		}
		in.To = to.String()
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
		if r.main {
			s.wake(id)
		}
		return nil, &r.message, nil
	}
	a := &Answer{service: s, contextID: contextID, session: id, holder: holder}
	if len(r.pending) > 0 {
		a.resume = denial(ctx, r.pending, in.Text)
		a.resume.toMain = in.To == ""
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
// among them; ahead of a call that follows a wait on sub-agents, every
// queued message as well; ahead of any other call, and each call of a
// resumed answer, only the interrupting ones, so a plain message waits for
// the answer to settle, while the model call or tool in flight finishes
// before an interrupting one is taken. It leaves the messages sent to a
// running or paused sub-agent to that sub-agent, and takes those sent to a
// finished, stopped, or failed one after the service's note naming the
// sub-agent and its status, sending message_redirected before each one's
// message_started. It marks the messages it takes with its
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
// decide, its other calls run, and its turn is appended with each pending
// call stored, as an [Interaction] with an id minted for it, in the
// turn's transaction. A sub-agent's call the policy asks a person to
// decide is stored the same way under its child session, and pauses the
// sub-agent alone: the child is paused, Run sends subagent_paused, and the
// main agent and the other sub-agents go on. Once no sub-agent runs, when
// the main agent stopped at an ask or a sub-agent paused, Run releases the
// lease, leaving held the results of the sub-agents that ended after the
// main agent's last model call, and sends interaction_required with the
// pending calls, the main agent's, then each paused sub-agent's, so the
// session waits, on no replica, for [Service.Resume] or an interrupting
// message. An answer from [Service.Resume], or from [Service.Begin] for an
// interrupting message that denies the pending calls, records every
// decision in one transaction, marking each decided child session with
// the response's id, and resumes each paused sub-agent with its own, as a
// running sub-agent of the answer, ahead of the main agent's first model
// call, while fewer than the policy's MaxSubagents run; a paused
// sub-agent holds no slot. A decided sub-agent with no free slot stays
// paused, waiting for one, and is never asked again: ahead of each model
// call, Run resumes the sub-agents that wait, those decided earliest
// first, into the slots then free, those an earlier answer left waiting
// before those it decided, and once no sub-agent runs it starts those
// still waiting rather than settling, unless the main agent stopped at an
// ask, which leaves them to the next answer. When the main agent had calls pending, it first sends a
// tool_result for each decided call and appends their outputs as one
// turn, numbered 0 on the stream, whose transaction records the
// decisions, then answers on as a message's answer does, taking only
// interrupting messages until it settles; when it had none, the main
// agent waits for its sub-agents' results, or a message for it, before
// its first model call.
//
// Before its first model call, Run marks each child session of the
// session still running, which only an answer that was cut off leaves,
// stopped, holding its result, and adds every result held on the
// session's children to the first call's input, ahead of the messages it
// takes; the transaction that appends that call's turn deletes them.
//
// An allowed or approved start_subagent call starts its sub-agent as a
// background task of the answer and answers at once; the sub-agent's
// events and its subagent_finished go to emit as it runs, and its result,
// held on its child session in the transaction that ends its run, is
// added to the input ahead of the main agent's next model call, whose
// turn's transaction deletes it, so a result an answer does not deliver
// before it ends reaches the session's next answer. A model
// call that calls no tools while sub-agents run waits for one to end, or
// for a message for the main agent, which [Service.Begin] on this replica
// signals and which Run reads the queue for every second while it waits,
// rather than settling, so the answer, and its request, last until no
// sub-agent runs. A running sub-agent takes the messages sent to it ahead
// of each of its model calls, at its first after its instruction,
// announcing each with a
// message_started carrying its id, and its turn's transaction deletes
// them from the queue. A message sent to a running or paused sub-agent
// does not keep the answer from settling. The main agent's
// relay_to_subagent call queues its message for a running sub-agent, which
// takes it as it takes a person's, or resumes a sub-agent that finished,
// stopped, or failed as a background task as start_subagent starts one;
// its stop_subagent call cancels a running sub-agent and answers once it
// has ended stopped, so its result is added ahead of the main agent's next
// model call. Run calls emit from one goroutine at a time.
//
// It returns the answer's error after error, joined with the lease's
// release's error, if any; after done or interaction_required, nil, or
// the release's error. When ctx ends, it stops the model call or the tool
// running, appends no turn for it, releases the lease, sends nothing
// more, and returns ctx's error, wrapped.
func (a *Answer) Run(ctx context.Context, emit func(Event)) error {
	s := a.service
	var sending sync.Mutex
	send := emit
	emit = func(e Event) {
		sending.Lock()
		defer sending.Unlock()
		send(e)
	}
	a.emit = emit
	a.children = &children{max: s.policy.MaxSubagents}
	a.kept = &kept{}
	a.wake = make(chan struct{}, 1)
	s.live.Store(a.session, a)
	defer s.live.CompareAndDelete(a.session, a)
	defer a.unwatch()
	prior, err := s.store.items(ctx, a.session)
	if err != nil {
		return a.end(ctx, emit, fmt.Errorf("%w: %w", errStore, err))
	}
	held, deferred, err := a.sweep(ctx)
	if err != nil {
		return a.end(ctx, emit, fmt.Errorf("%w: %w", errStore, err))
	}
	session := slices.Clone(prior)
	var (
		taken   []queuedRow
		stopped []Interaction
		plain   bool
		waited  bool
		idle    bool
	)
	resumed := a.resume
	a.resume = nil
	waiting, err := a.waiting(ctx, deferred, resumed)
	if err != nil {
		return a.end(ctx, emit, fmt.Errorf("%w: %w", errStore, err))
	}
	proceed := func(ctx context.Context) error {
		rest, err := a.proceed(ctx, waiting)
		waiting = rest
		if err != nil {
			return fmt.Errorf("%w: %w", errStore, err)
		}
		return nil
	}
	loop := agent.Loop{
		Client:       s.policy.Agent,
		Model:        s.policy.Model,
		Instructions: s.instructions(),
		Tools:        s.bind(a.contextID, a.session, prior, a).tools(),
		Policy:       s.Policy(a.contextID),
		MaxCalls:     s.policy.MaxCalls,
		Wake:         a.wake,
		OnTaskEnd:    a.children.release,
		OnWait: func(ctx context.Context, _ int) {
			waited = true
			a.watch(ctx)
		},
		Before: func(ctx context.Context, call int) ([]protocol.Item, error) {
			a.unwatch()
			all := plain && call == 1 || waited
			waited = false
			queued, err := s.store.take(ctx, a.session, a.holder, s.policy.Lease, func(m queuedRow) bool {
				return !m.held() && (all || m.Interrupt)
			})
			if err != nil {
				if errors.Is(err, errLeaseLost) {
					return nil, err
				}
				return nil, fmt.Errorf("%w: %w", errStore, err)
			}
			taken = queued
			items := make([]protocol.Item, 0, len(held)+len(a.late)+len(taken))
			items = append(items, held...)
			held = nil
			items = append(items, a.late...)
			a.late = nil
			for _, m := range taken {
				text := m.Text
				if m.Child != nil {
					status := *m.Status
					emit(Event{Name: EventMessageRedirected, Data: MessageRedirected{Agent: *m.Child, Status: status}})
					text = fmt.Sprintf(redirectNote, *m.Child, status, m.Text)
				}
				emit(Event{Name: EventMessageStarted, Data: MessageStarted{ID: m.ID, Text: m.Text}})
				items = append(items, userText(text))
			}
			if err := proceed(ctx); err != nil {
				return nil, err
			}
			a.input, a.reported = items, ""
			return items, nil
		},
		OnEvent: func(e protocol.Event) {
			switch d := e.(type) {
			case protocol.OutputTextDelta:
				emit(Event{Name: EventTextDelta, Data: TextDelta{Delta: d.Delta}})
			case protocol.ResponseCompleted:
				if d.Response != nil {
					a.reported = d.Response.Model
				}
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
				stopped = nil
				resumed = nil
				return nil
			}
			delivered := a.kept.taken(turn.Input)
			hold := func(ctx context.Context, tx *sqlate.Tx, q *event.Queue) error {
				if err := s.store.takeIn(ctx, tx, a.session, a.holder, s.policy.Lease, taken); err != nil {
					return err
				}
				if len(delivered) > 0 {
					if err := s.store.deliverIn(ctx, tx, a.session, delivered); err != nil {
						return err
					}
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
			stopped = pending
			if decided != nil {
				resumed = nil
			}
			a.kept.drop(delivered)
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
		switch {
		case resumed != nil && len(agent.Unanswered(session)) > 0:
			a.decided = resumed
			result, err = loop.Resume(ctx, session, resumed.decisions(a.session, session))
			a.decided = nil
		case resumed != nil:
			r := resumed
			resumed = nil
			if err := s.holdDecided(ctx, a, r); err != nil {
				if !errors.Is(err, errLeaseLost) {
					err = fmt.Errorf("%w: %w", errStore, err)
				}
				return a.end(ctx, emit, err)
			}
			result, err = loop.Await(ctx, session, func(ctx context.Context) error {
				if r.toMain {
					a.signal()
				}
				return proceed(ctx)
			})
		case idle:
			idle = false
			result, err = loop.Await(ctx, session, proceed)
		default:
			result, err = loop.Run(ctx, session)
		}
		if err != nil {
			return a.end(ctx, emit, err)
		}
		if len(waiting) > 0 && len(result.Pending) == 0 && len(result.Suspended) == 0 {
			idle = true
			continue
		}
		asks := a.children.paused()
		if len(result.Pending) > 0 || len(result.Suspended) > 0 || len(asks) > 0 {
			var own []Interaction
			if len(result.Pending) > 0 {
				own = stopped
			}
			return a.stop(ctx, emit, append(own, asks...))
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

func userText(text string) protocol.Message {
	return protocol.Message{
		Role:    protocol.RoleUser,
		Content: []protocol.ContentPart{protocol.InputText{Text: text}},
	}
}

func (s *Service) wake(session string) {
	if a, ok := s.live.Load(session); ok {
		a.(*Answer).signal()
	}
}

func (a *Answer) signal() {
	select {
	case a.wake <- struct{}{}:
	default:
	}
}

func (a *Answer) watch(ctx context.Context) {
	a.unwatch()
	ctx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	a.watching = func() {
		cancel()
		<-done
	}
	go func() {
		defer close(done)
		tick := time.NewTicker(pollAfter)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
			if ready, err := a.service.store.ready(ctx, a.session); err == nil && ready {
				a.signal()
				return
			}
		}
	}()
}

func (a *Answer) unwatch() {
	if a.watching != nil {
		a.watching()
		a.watching = nil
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
