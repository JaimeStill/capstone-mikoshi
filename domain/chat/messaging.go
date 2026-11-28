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
// context, not a change to it. Its type and its data are public API: a
// consumer in another service binds both.
var ChatTurnCommitted = event.Define[TurnCommittedData]("mikoshi.chat.turn.committed")

// Recorder is the recorder the layer emits its events through, in the
// append's own transaction: go-messaging's Runtime.Recorder, which the
// composition root injects.
type Recorder = event.Recorder[*sqlate.Tx]

func raiseCommitted(ctx context.Context, q *event.Queue, contextID, session string, turn agent.Turn, model string, citations []Citation, textCap int) {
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
