package chat

import (
	"context"
	"unicode/utf8"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/correlation"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

// ChatTurnCommitted is the event each committed model call emits, one per
// turn an append writes, committed in the transaction that writes the
// turn, so it is published exactly when the turn stands, and never for a
// model call that is cancelled or fails, which appends nothing. Its
// subject is the id of the context the session belongs to, and its data
// the turn's account, [TurnCommittedData]. A turn records activity in a
// context, not a change to it. A bound analysis's sub-agent's turns, in a
// child session, emit none. Its type and its data are public API: a
// consumer in another service binds both.
var ChatTurnCommitted = event.Define[TurnCommittedData]("mikoshi.chat.turn.committed")

// The events the rules' edits emit, one per add or removal, each
// committed in the transaction that makes the edit, so it is published
// exactly when the edit stands, and never for one that is refused or
// fails. Each event's subject is the id of the context the rule is
// attached to, and its data the rule, [RuleData]. Their types and their
// data are public API: a consumer in another service binds both.
var (
	// ChatRuleAdded is the event an add emits, its data the rule as the
	// add stored it.
	ChatRuleAdded = event.Define[RuleData]("mikoshi.chat.rule.added")
	// ChatRuleRemoved is the event a removal emits, its data the rule as
	// it stood when it was removed.
	ChatRuleRemoved = event.Define[RuleData]("mikoshi.chat.rule.removed")
)

// The events a person's commands on a session emit, each committed in the
// transaction that makes the change, so it is published exactly when the
// change stands, and never for a command that is refused, fails, or
// changes nothing, as a rename to the name the session has. Each event's
// subject is the id of the context the session belongs to. A session that
// goes with its context, or that the [Reclaimer] deletes, a save, an
// unsave, the name a first message gives, and a child session emit none.
// Their types and their data are public API: a consumer in another service
// binds both.
var (
	// ChatSessionCreated is the event a create emits, its data the session.
	ChatSessionCreated = event.Define[SessionData]("mikoshi.chat.session.created")
	// ChatSessionRenamed is the event a rename emits, its data the session
	// under its new name.
	ChatSessionRenamed = event.Define[SessionData]("mikoshi.chat.session.renamed")
	// ChatSessionDeleted is the event a deletion emits, its data the
	// session's ids.
	ChatSessionDeleted = event.Define[SessionDeletedData]("mikoshi.chat.session.deleted")
)

// ChatInteractionRequired is the event that says a session began to wait
// on a person's decision, committed in the transaction that makes the wait
// readable: the turn that stores the session's own pending calls, after
// its ChatTurnCommitted, or a sub-agent's pause at its calls, one event for
// each. Its subject is the id of the session a response goes to, the
// parent's for a sub-agent, and its data the calls that wait,
// [InteractionRequiredData]. It is a prompt to read the session again, not
// a record of what waits: by the time it is read, the calls may be decided
// or the session gone. Its type and its data are public API: a consumer in
// another service binds both.
var ChatInteractionRequired = event.Define[InteractionRequiredData]("mikoshi.chat.interaction.required")

// ChatInteractionDecided is the event a person's response to an
// answer's pending calls emits, one per response, committed in the
// transaction that records the session's own decisions with their
// outputs, so it is published once those decisions stand; it names the
// decisions of the child sessions the response resumed too, each recorded
// before it in the child's own decided turn. Its subject is the id of the
// session whose route took the response, and its data the decisions,
// [InteractionDecidedData]. An always approval's allow rule, written in
// the same transaction as its decision, emits no ChatRuleAdded of its
// own: this event names it. Its type and its data are public API: a
// consumer in another service binds both.
var ChatInteractionDecided = event.Define[InteractionDecidedData]("mikoshi.chat.interaction.decided")

// Recorder is the recorder the layer emits its events through, in the
// append's own transaction: go-messaging's Runtime.Recorder, which the
// composition root injects.
type Recorder = event.Recorder[*sqlate.Tx]

func raiseCommitted(ctx context.Context, q *event.Queue, contextID, session string, turn agent.Turn, served *string, citations []Citation, textCap int) {
	var model string
	if served != nil {
		model = *served
	}
	text, truncated := capText(answerText(turn.Output), textCap)
	tools := []string{}
	for _, item := range turn.Output {
		if fc, ok := item.(protocol.FunctionCall); ok {
			tools = append(tools, fc.Name)
		}
	}
	ChatTurnCommitted.Raise(q, contextID, TurnCommittedData{
		SessionID: session,
		TookMS:    turn.Took.Milliseconds(),
		Usage: Usage{
			InputTokens:     turn.Usage.InputTokens,
			OutputTokens:    turn.Usage.OutputTokens,
			TotalTokens:     turn.Usage.TotalTokens,
			CachedTokens:    turn.Usage.InputTokensDetails.CachedTokens,
			ReasoningTokens: turn.Usage.OutputTokensDetails.ReasoningTokens,
		},
		Model:     model,
		ToolCalls: tools,
		Citations: citations,
		Text:      text,
		Truncated: truncated,
	}, correlation.RaiseOptions(ctx))
}

func capText(text string, limit int) (string, bool) {
	if len(text) <= limit {
		return text, false
	}
	cut := limit
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut], true
}

func raiseRule(ctx context.Context, q *event.Queue, kind event.EventKind[RuleData], r Rule) {
	kind.Raise(q, r.ContextID, RuleData{ID: r.ID, ContextID: r.ContextID, Tool: r.Tool, Argument: r.Argument, Values: r.Values, Effect: r.Effect}, correlation.RaiseOptions(ctx))
}

func raiseSession(ctx context.Context, q *event.Queue, kind event.EventKind[SessionData], s Session) {
	kind.Raise(q, s.ContextID, SessionData{ID: s.ID, ContextID: s.ContextID, Name: s.Name}, correlation.RaiseOptions(ctx))
}

func raiseDeleted(ctx context.Context, q *event.Queue, contextID, id string) {
	ChatSessionDeleted.Raise(q, contextID, SessionDeletedData{ID: id, ContextID: contextID}, correlation.RaiseOptions(ctx))
}

func raiseRequired(ctx context.Context, q *event.Queue, session string, waiting []Interaction) {
	calls := make([]RequiredCall, len(waiting))
	for i, w := range waiting {
		calls[i] = RequiredCall{InteractionID: w.ID, Tool: w.Name}
	}
	ChatInteractionRequired.Raise(q, session, InteractionRequiredData{SessionID: session, Calls: calls}, correlation.RaiseOptions(ctx))
}

func raiseDecided(ctx context.Context, q *event.Queue, session, decisionID string, calls []DecidedCall) {
	ChatInteractionDecided.Raise(q, session, InteractionDecidedData{SessionID: session, DecisionID: decisionID, Calls: calls}, correlation.RaiseOptions(ctx))
}
