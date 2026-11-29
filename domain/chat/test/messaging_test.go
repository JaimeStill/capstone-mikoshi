package chat_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

func answered(text string) agent.Turn {
	return agent.Turn{
		Call: 2,
		Output: []protocol.Item{
			protocol.FunctionCall{CallID: "c1", Name: "search", Arguments: `{"query":"harbor"}`},
			protocol.Message{Role: protocol.RoleAssistant, Content: []protocol.ContentPart{protocol.OutputText{Text: text}}},
			protocol.FunctionCall{CallID: "c2", Name: "read", Arguments: `{}`},
		},
		ToolOutputs: []protocol.FunctionCallOutput{{CallID: "c1", Output: "{}"}, {CallID: "c2", Output: "{}"}},
		Usage: protocol.Usage{
			InputTokens: 10, OutputTokens: 5, TotalTokens: 15,
			InputTokensDetails:  protocol.InputTokensDetails{CachedTokens: 4},
			OutputTokensDetails: protocol.OutputTokensDetails{ReasoningTokens: 2},
		},
		Model: "served",
		Took:  1500 * time.Millisecond,
	}
}

func TestAppend_EmitsTheTurnsEventInItsTransaction(t *testing.T) {
	s, rec := chattest.Service(t, chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.TurnRows(priorSearch(t)), chattest.EventWritten())
	ctx := web.WithRequestID(context.Background(), chattest.RequestID)
	if err := s.Append(ctx, chattest.SessionID, answered("north [h1], not [h7]")); err != nil {
		t.Fatal(err)
	}
	chattest.SameOps(t, rec, begin, q, x, q, x, commit)
	if write := rec.Calls()[4]; !outboxtest.IsWrite(write) {
		t.Fatalf("call 4 = %s, want the outbox's insert, ahead of the turn's commit", write.SQL)
	}
	events := outboxtest.Committed(t, rec)
	if len(events) != 1 {
		t.Fatalf("events committed = %d, want 1", len(events))
	}
	outboxtest.Want(t, events[0], "mikoshi.chat.turn.committed", chattest.ContextID, chattest.RequestID, map[string]any{
		"session_id": chattest.SessionID,
		"took_ms":    1500,
		"usage": map[string]any{
			"input_tokens": 10, "output_tokens": 5, "total_tokens": 15, "cached_tokens": 4, "reasoning_tokens": 2,
		},
		"model":      "served",
		"tool_calls": []string{"search", "read"},
		"citations": []any{map[string]any{"handle": "h1", "occurrences": []any{map[string]any{
			"item_id": occurrence.ItemID, "source": "output",
			"chunk": map[string]any{"source_text_sha256": "ab", "chunker": 1, "index": 2},
			"span":  map[string]any{"start": 3, "end": 9},
		}}}},
		"text":      "north [h1], not [h7]",
		"truncated": false,
	})
}

func TestAppend_CapsTheEventsTextAtACharacterBoundary(t *testing.T) {
	cases := []struct {
		name, text, want string
		truncated        bool
	}{
		{"within the cap", "abcdefgh", "abcdefgh", false},
		{"past the cap", "abcdefghij", "abcdefgh", true},
		{"a rune across the cap", "abcdefgé", "abcdefg", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			opts := chattest.Policy
			opts.EventTextCap = 8
			s, rec := chattest.ServiceWith(t, opts, chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.TurnRows(), chattest.EventWritten())
			if err := s.Append(t.Context(), chattest.SessionID, answered(c.text)); err != nil {
				t.Fatal(err)
			}
			events := outboxtest.Committed(t, rec)
			if len(events) != 1 {
				t.Fatalf("events committed = %d, want 1", len(events))
			}
			var got chat.TurnCommittedData
			if err := json.Unmarshal(events[0].Data, &got); err != nil {
				t.Fatal(err)
			}
			if got.Text != c.want || got.Truncated != c.truncated {
				t.Errorf("text %q truncated %v, want %q truncated %v", got.Text, got.Truncated, c.want, c.truncated)
			}
		})
	}
}

func TestAppend_AFailedAppendEmitsNothing(t *testing.T) {
	failed := sqltest.Response{Err: errors.New("disk full")}
	s, rec := chattest.Service(t, chattest.SessionRows(chattest.SessionID), failed)
	if err := s.Append(t.Context(), chattest.SessionID, answered("lost")); err == nil {
		t.Fatal("Append = nil, want the insert's error")
	}
	chattest.SameOps(t, rec, begin, q, x, rollback)
	if got := outboxtest.Writes(rec); len(got) != 0 {
		t.Errorf("outbox writes = %d, want none", len(got))
	}
}
