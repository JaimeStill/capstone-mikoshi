package chat_test

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
)

func turnJSON(t *testing.T, items ...any) string {
	t.Helper()
	b, err := json.Marshal(items)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func userItem(text string) map[string]any {
	return map[string]any{"type": "message", "role": "user", "content": []any{map[string]any{"type": "input_text", "text": text}}}
}

func callItem(id, name, args string) map[string]any {
	return map[string]any{"type": "function_call", "call_id": id, "name": name, "arguments": args}
}

func TestService_ResumeMatchesAChildsCallUnderItsParentsCallApartFromTheParentsOwn(t *testing.T) {
	childCall := func(parentCall string, p chat.Interaction) []driver.Value {
		return []driver.Value{p.ID, "c1", p.Name, p.Arguments, chattest.ChildID, chattest.TargetID, parentCall}
	}
	pending := func() sqltest.Response {
		return sqltest.Response{
			Columns: []string{"id", "call_id", "name", "arguments", "session_id", "context_id", "parent_call_id"},
			Rows: [][]driver.Value{
				{chattest.Asked.ID, "c1", chattest.Asked.Name, chattest.Asked.Arguments, chattest.SessionID, chattest.ContextID, nil},
				childCall("b1", chat.Interaction{ID: "0190a5d1-7a2b-7c3d-8e4f-0000000000b2", Name: "read", Arguments: chattest.Asked.Arguments}),
				childCall("b2", chat.Interaction{ID: "0190a5d1-7a2b-7c3d-8e4f-0000000000b3", Name: "read", Arguments: chattest.Asked.Arguments}),
			},
		}
	}
	approve := func(call string) chat.Decision { return chat.Decision{CallID: call, Decision: chat.DecisionApprove} }
	s, _ := chattest.ServiceWith(t, chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never")), chattest.Affected(1), pending(), chattest.Affected(1))
	if _, err := s.Resume(t.Context(), chattest.ContextID, chattest.SessionID, chat.Decisions{Decisions: []chat.Decision{approve("c1"), approve("b1/c1"), approve("b2/c1")}}); err != nil {
		t.Fatalf("Resume deciding c1, b1/c1, and b2/c1 apart = %v, want nil", err)
	}
	s, _ = chattest.ServiceWith(t, chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never")), chattest.Affected(1), pending())
	if _, err := s.Resume(t.Context(), chattest.ContextID, chattest.SessionID, chat.Decisions{Decisions: []chat.Decision{approve("c1")}}); !errors.Is(err, chat.ErrValidation) ||
		!strings.Contains(err.Error(), "b1/c1, b2/c1") {
		t.Errorf("Resume deciding c1 alone = %v, want the children's calls undecided", err)
	}
}

const decisionsPath = chattest.SessionsPath + "/" + chattest.SessionID + "/decisions"

func TestRoutes_DecisionsStreamTheResumedAnswer(t *testing.T) {
	turn := turnJSON(t, userItem(chattest.Question), callItem("c1", "read", chattest.Asked.Arguments))
	h, _ := routesWith(t, chattest.AgentPolicy(t, 2, chattest.TextReply(t, "Not read.")), chattest.Script(
		chattest.Opened(chattest.Asked),
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(turn)},
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Claimed(), chattest.Committed(), chattest.Released(),
	)...)
	res := serveJSON(h, http.MethodPost, decisionsPath, `{"decisions":[{"call_id":"c1","decision":"deny"}]}`)
	if res.Code != http.StatusOK || res.Header().Get("Content-Type") != "text/event-stream" {
		t.Fatalf("status = %d, Content-Type %q (body %s), want a 200 event stream", res.Code, res.Header().Get("Content-Type"), res.Body)
	}
	dec := sse.NewDecoder(res.Body)
	var got, data []string
	for {
		e, err := dec.Next()
		if err != nil {
			break
		}
		got, data = append(got, e.Type), append(data, string(e.Data))
	}
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if data[1] != `{"call":0,"citations":[]}` || !strings.Contains(data[0], "the person denied the call") {
		t.Errorf("decided events = %v, want the denial's output and call 0's turn", data[:2])
	}
}

func TestRoutes_DecisionsRefusals(t *testing.T) {
	opts := chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never"))
	for name, c := range map[string]struct {
		responses []sqltest.Response
		body      string
		want      int
	}{
		"malformed body":     {nil, `{"decisions":`, http.StatusBadRequest},
		"unknown field":      {nil, `{"decision":[]}`, http.StatusBadRequest},
		"unknown decision":   {nil, `{"decisions":[{"call_id":"c1","decision":"later"}]}`, http.StatusBadRequest},
		"always on a denial": {nil, `{"decisions":[{"call_id":"c1","decision":"deny","always":true}]}`, http.StatusBadRequest},
		"undecided call":     {[]sqltest.Response{chattest.Affected(1), chattest.PendingRows(chattest.Asked)}, `{"decisions":[]}`, http.StatusBadRequest},
		"nothing pending":    {[]sqltest.Response{chattest.Affected(1), chattest.PendingRows()}, `{"decisions":[{"call_id":"c1","decision":"deny"}]}`, http.StatusConflict},
		"held lease":         {[]sqltest.Response{chattest.Affected(1), chattest.PendingRows(chattest.Asked), chattest.Affected(0)}, `{"decisions":[{"call_id":"c1","decision":"deny"}]}`, http.StatusConflict},
		"unknown session":    {[]sqltest.Response{chattest.Affected(0)}, `{"decisions":[{"call_id":"c1","decision":"deny"}]}`, http.StatusNotFound},
	} {
		h, _ := routesWith(t, opts, c.responses...)
		if res := serveJSON(h, http.MethodPost, decisionsPath, c.body); res.Code != c.want {
			t.Errorf("%s: status = %d (body %s), want %d", name, res.Code, res.Body, c.want)
		}
	}
	h, _ := routes(t)
	if res := serveJSON(h, http.MethodPost, decisionsPath, `{"decisions":[]}`); res.Code != http.StatusServiceUnavailable {
		t.Errorf("no agent: status = %d, want 503", res.Code)
	}
}

func TestAnswer_AnInterruptingMessageWhileAnotherAnswerHoldsTheLeaseIsQueued(t *testing.T) {
	for name, c := range map[string][]sqltest.Response{
		"no pending call":           {chattest.Affected(1), chattest.Affected(0), chattest.PendingRows(), chattest.QueuedRows(chattest.Interrupting(chattest.QueuedID, "stop"))},
		"pending calls, held lease": {chattest.Affected(1), chattest.Affected(0), chattest.PendingRows(chattest.Asked), chattest.Affected(0), chattest.QueuedRows(chattest.Interrupting(chattest.QueuedID, "stop"))},
	} {
		s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never")), c...)
		a, msg, err := s.Begin(t.Context(), chattest.ContextID, chattest.SessionID, chat.SendMessage{Text: "stop", Interrupt: true})
		if err != nil || a != nil || msg == nil || !msg.Interrupt || msg.ID != chattest.QueuedID {
			t.Errorf("%s: Begin = %v, %+v, %v, want the message queued, flagged interrupt", name, a, msg, err)
		}
		if got := chattest.CallsTo(rec, "UPDATE chat_interaction"); len(got) != 0 {
			t.Errorf("%s: decisions = %d, want none", name, len(got))
		}
	}
}
