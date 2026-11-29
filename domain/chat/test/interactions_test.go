package chat_test

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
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

func TestAnswer_AnAskByAStoredRuleStopsTheAnswerWithItsPendingCall(t *testing.T) {
	opts := chattest.AgentPolicy(t, 4, chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "read", Args: `{"item_id":"` + chattest.ItemID + `"}`}), chattest.TextReply(t, "never"))
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(),
		chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{chattest.PathRows(chattest.StepRule{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Effect: agent.Ask})},
		chattest.Stopped(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{chattest.Affected(1)},
	)...)
	events, err := chattest.Answer(web.WithRequestID(t.Context(), chattest.RequestID), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageStarted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	required := events[3].Data.(chat.InteractionRequired)
	if len(required.Interactions) != 1 {
		t.Fatalf("interaction_required = %+v, want the one pending call", required)
	}
	got := required.Interactions[0]
	if _, err := uuid.Parse(got.ID); err != nil || got.CallID != "c1" || got.Name != "read" || got.Arguments != chattest.Asked.Arguments {
		t.Errorf("interaction = %+v, want the read call with a minted id", got)
	}
	inserts := chattest.CallsTo(rec, "INSERT INTO chat_interaction")
	if len(inserts) != 1 {
		t.Fatalf("interaction inserts = %d, want one, in the turn's transaction", len(inserts))
	}
	if a := inserts[0].Args; a[0] != got.ID || a[1] != chattest.SessionID || fmt.Sprint(a[2]) != "0" || a[3] != "c1" || a[4] != "read" || a[5] != chattest.Asked.Arguments {
		t.Errorf("insert args = %v, want the event's interaction stored under the session", a)
	}
	if got := len(chattest.CallsTo(rec, "SELECT id, text, interrupt, queued_at")); got != 1 {
		t.Errorf("queue reads = %d, want only the call's take: the stop reads no queue", got)
	}
	if got := chattest.CallsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
		t.Errorf("releases = %d, want 1", len(got))
	}
	if got := chattest.CallsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the asked read never runs", len(got))
	}
	committed := outboxtest.Committed(t, rec)
	if len(committed) != 1 || committed[0].Type != chat.ChatTurnCommitted.Type() {
		t.Fatalf("events committed = %+v, want the stopped turn's", committed)
	}
}

func askReadInContext() sqltest.Response {
	return chattest.PathRows(chattest.StepRule{Context: chattest.ContextID, ID: chattest.RuleA, Tool: "read", Effect: agent.Ask}, chattest.StepRule{Context: contexts.Root, Depth: 1})
}

func stopRead(t *testing.T) (string, chat.Interaction) {
	t.Helper()
	s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, 4, chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "read", Args: chattest.Asked.Arguments})), chattest.Script(
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)), []sqltest.Response{askReadInContext()},
		chattest.Stopped(chattest.Queued(chattest.OwnID, chattest.Question)), []sqltest.Response{chattest.Affected(1)},
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if got := events[len(events)-1]; got.Name != chat.EventInteractionRequired {
		t.Fatalf("last event = %+v, want interaction_required", got)
	}
	if got := chattest.CallsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Fatalf("subtree walks = %d, want none: the read never runs before the decision", len(got))
	}
	turn := chattest.CallsTo(rec, "INSERT INTO chat_turn")[0].Args[1].(string)
	a := chattest.CallsTo(rec, "INSERT INTO chat_interaction")[0].Args
	return turn, chat.Interaction{ID: a[0].(string), CallID: a[3].(string), Name: a[4].(string), Arguments: a[5].(string)}
}

func TestAnswer_AFreshServiceResumesAnApprovalFromTheStoredRowsAndAlwaysAllowsTheKeysValue(t *testing.T) {
	turn, pending := stopBound(t)
	seen := new(chattest.Requests)
	s, rec := chattest.ServiceWith(t, chattest.RecordingPolicy(t, 4, seen, chattest.TextReply(t, findings), chattest.TextReply(t, "Saved it.")), chattest.Script(
		chattest.Opened(pending),
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(turn)},
		[]sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), target(), chattest.PathRows()},
		childStarted(), childCommitted(false),
		analysisSaved(),
		[]sqltest.Response{chattest.Affected(1), chattest.RuleRows(chattest.RuleC, "bound_analysis", "target", `["`+chattest.TargetID+`"]`, agent.Allow), chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Claimed(), chattest.Committed(), chattest.Released(),
	)...)
	a := chattest.ResumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionApprove, Always: true})
	events, err := chattest.Answer(web.WithRequestID(t.Context(), chattest.RequestID), a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data.(chat.ToolResult); got.CallID != "c1" {
		t.Errorf("tool_result = %+v, want the approved call's", got)
	}
	if out := toolOutput(t, events); out.ItemID != chattest.ItemID || out.Content != findings {
		t.Errorf("output = %+v, want the approved call's output: the analysis's id and content", out)
	}
	if got := events[1].Data.(chat.TurnCommitted); got.Call != 0 || got.Citations == nil {
		t.Errorf("first turn_committed = %+v, want call 0, the decided calls' turn", got)
	}
	child := chattest.CallsTo(rec, "INSERT INTO chat_session")
	if len(child) != 1 || child[0].Args[1] != chattest.TargetID || child[0].Args[4] != "c1" {
		t.Fatalf("child inserts = %+v, want the approved call run once, over its target", child)
	}
	calls := seen.Messages()
	if len(calls) != 2 || calls[0][1].Text != "Summarize the harbor." {
		t.Fatalf("model calls = %v, want the approved call's sub-agent, given its instruction, then the parent's", calls)
	}
	if got := chattest.Roles(calls[1]); !reflect.DeepEqual(got, []string{"system", "user", "assistant", "tool"}) {
		t.Errorf("resumed model call's roles = %v, want the stored turn and the approved call's output", got)
	}

	rule := chattest.CallsTo(rec, "INSERT INTO chat_rule")
	if len(rule) != 1 || rule[0].Args[1] != chattest.ContextID || rule[0].Args[2] != "bound_analysis" || rule[0].Args[3] != "target" || rule[0].Args[4] != `["`+chattest.TargetID+`"]` || rule[0].Args[5] != "allow" {
		t.Fatalf("rule inserts = %+v, want an allow on bound_analysis's target at the session's context", rule)
	}
	decided := chattest.CallsTo(rec, "UPDATE chat_interaction")
	if len(decided) != 1 {
		t.Fatalf("decision updates = %d, want 1", len(decided))
	}
	d := decided[0].Args
	decisionID, _ := d[2].(string)
	if _, err := uuid.Parse(decisionID); err != nil || d[0] != "approve" || d[1] != nil || d[4] != chattest.RequestID || d[5] != chattest.RuleC || d[6] != pending.ID || d[7] != chattest.SessionID {
		t.Errorf("decision args = %v, want approve, no note, a minted decision id, the request id, the rule, and the interaction", d)
	}
	if at, ok := d[3].(time.Time); !ok || at.IsZero() || time.Since(at) > time.Minute {
		t.Errorf("decided at = %v, want the time the response was taken", d[3])
	}
	appends := chattest.CallsTo(rec, "INSERT INTO chat_turn")
	if len(appends) != 3 || appends[0].Args[0] != chattest.ChildID || appends[1].Args[0] != chattest.SessionID || appends[1].Args[len(appends[1].Args)-1] != nil {
		t.Fatalf("appends = %+v, want the child's turn, the decided calls' turn, with no served model, then the model call's", appends)
	}
	var stored chat.Items
	if err := json.Unmarshal([]byte(appends[1].Args[1].(string)), &stored); err != nil || len(stored) != 1 {
		t.Errorf("decided turn = %s (%v), want the approved call's output alone", appends[1].Args[1], err)
	}

	committed := outboxtest.Committed(t, rec)
	types := make([]string, len(committed))
	for i, e := range committed {
		types[i] = e.Type
	}
	wantTypes := []string{"mikoshi.item.created", "mikoshi.context.item.added", chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type(), chat.ChatTurnCommitted.Type()}
	if !reflect.DeepEqual(types, wantTypes) {
		t.Fatalf("events committed = %v, want %v: no rule.added", types, wantTypes)
	}
	outboxtest.Want(t, committed[2], chat.ChatInteractionDecided.Type(), chattest.SessionID, chattest.RequestID, map[string]any{
		"session_id":  chattest.SessionID,
		"decision_id": decisionID,
		"calls": []any{map[string]any{
			"interaction_id": pending.ID, "tool": "bound_analysis", "decision": "approve", "rule_id": chattest.RuleC,
		}},
	})
	var call0 chat.TurnCommittedData
	if err := json.Unmarshal(committed[3].Data, &call0); err != nil {
		t.Fatal(err)
	}
	if call0.SessionID != chattest.SessionID || call0.Model != "" || len(call0.ToolCalls) != 0 || call0.Text != "" {
		t.Errorf("decided turn's event = %+v, want the session's turn with no model, calls, or text", call0)
	}
}

func TestAnswer_AlwaysOnAToolWithNoKeyAllowsTheWholeTool(t *testing.T) {
	turn, pending := stopRead(t)
	s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, 4, chattest.TextReply(t, "Read.")), chattest.Script(
		chattest.Opened(pending),
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(turn)},
		[]sqltest.Response{askReadInContext(), subtree(), itemRows(chattest.ItemID), chunkRows("the harbor lies north")},
		[]sqltest.Response{chattest.Affected(1), chattest.RuleRows(chattest.RuleC, "read", "", "", agent.Allow), chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Claimed(), chattest.Committed(), chattest.Released(),
	)...)
	if _, err := chattest.Answer(t.Context(), chattest.ResumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionApprove, Always: true})); err != nil {
		t.Fatal(err)
	}
	rule := chattest.CallsTo(rec, "INSERT INTO chat_rule")
	if len(rule) != 1 || rule[0].Args[2] != "read" || rule[0].Args[3] != nil || rule[0].Args[4] != nil || rule[0].Args[5] != "allow" {
		t.Fatalf("rule inserts = %+v, want an allow on every call of read", rule)
	}
}

func TestAnswer_ADenialSendsTheNoteAndAResumedAnswerStopsAgainAtTheNextAsk(t *testing.T) {
	turn, pending := stopRead(t)
	next := `{"item_id":"` + itemB + `"}`
	s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, 4, chattest.ToolReply(t, chattest.ModelCall{ID: "c2", Name: "read", Args: next})), chattest.Script(
		chattest.Opened(pending),
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(turn)},
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Claimed(),
		[]sqltest.Response{askReadInContext()},
		chattest.Stopped(),
		[]sqltest.Response{chattest.Affected(1)},
	)...)
	a := chattest.ResumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionDeny, Note: "not that one"})
	events, err := chattest.Answer(web.WithRequestID(t.Context(), chattest.RequestID), a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data.(chat.ToolResult).Output; got != `{"error":"the person denied the call","note":"not that one"}` {
		t.Errorf("denied output = %s, want the denial with the note", got)
	}
	if got := events[4].Data.(chat.InteractionRequired).Interactions; len(got) != 1 || got[0].CallID != "c2" || got[0].Arguments != next {
		t.Errorf("interaction_required = %+v, want the second ask", got)
	}
	if got := chattest.CallsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the denied call and the second ask never run", len(got))
	}
	if got := chattest.CallsTo(rec, "INSERT INTO chat_rule"); len(got) != 0 {
		t.Errorf("rule inserts = %d, want none for a denial", len(got))
	}
	d := chattest.CallsTo(rec, "UPDATE chat_interaction")[0].Args
	if d[0] != "deny" || d[1] != "not that one" || d[5] != nil {
		t.Errorf("decision args = %v, want the denial with its note and no rule", d)
	}
	committed := outboxtest.Committed(t, rec)
	outboxtest.Want(t, committed[0], chat.ChatInteractionDecided.Type(), chattest.SessionID, chattest.RequestID, map[string]any{
		"session_id":  chattest.SessionID,
		"decision_id": d[2],
		"calls":       []any{map[string]any{"interaction_id": pending.ID, "tool": "read", "decision": "deny"}},
	})
	if got := chattest.CallsTo(rec, "INSERT INTO chat_interaction"); len(got) != 1 || got[0].Args[3] != "c2" {
		t.Errorf("interaction inserts = %+v, want the second ask stored", got)
	}
}

func TestService_ResumeRefusals(t *testing.T) {
	other := chat.Interaction{ID: "0190a5d1-7a2b-7c3d-8e4f-0000000000b2", CallID: "c2", Name: "bound_analysis", Arguments: `{}`}
	approve := func(call string) chat.Decision { return chat.Decision{CallID: call, Decision: chat.DecisionApprove} }
	cases := []struct {
		name      string
		decisions []chat.Decision
		responses []sqltest.Response
		ops       []sqltest.Op
		want      error
	}{
		{"an unknown decision", []chat.Decision{{CallID: "c1", Decision: "maybe"}}, nil, nil, chat.ErrValidation},
		{"no call id", []chat.Decision{{Decision: chat.DecisionDeny}}, nil, nil, chat.ErrValidation},
		{"always on a denial", []chat.Decision{{CallID: "c1", Decision: chat.DecisionDeny, Always: true}}, nil, nil, chat.ErrValidation},
		{"a pending call undecided", []chat.Decision{approve("c1")}, []sqltest.Response{chattest.Affected(1), chattest.PendingRows(chattest.Asked, other)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"a call decided twice", []chat.Decision{approve("c1"), approve("c1")}, []sqltest.Response{chattest.Affected(1), chattest.PendingRows(chattest.Asked)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"a call not pending", []chat.Decision{approve("c1"), approve("c9")}, []sqltest.Response{chattest.Affected(1), chattest.PendingRows(chattest.Asked)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"no decisions", nil, []sqltest.Response{chattest.Affected(1), chattest.PendingRows(chattest.Asked)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"always on a call naming no key value", []chat.Decision{{CallID: "c2", Decision: chat.DecisionApprove, Always: true}}, []sqltest.Response{chattest.Affected(1), chattest.PendingRows(other)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"nothing pending", []chat.Decision{approve("c1")}, []sqltest.Response{chattest.Affected(1), chattest.PendingRows()}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrNothingPending},
		{"a held lease", []chat.Decision{approve("c1")}, []sqltest.Response{chattest.Affected(1), chattest.PendingRows(chattest.Asked), chattest.Affected(0)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpExec, sqltest.OpRollback}, chat.ErrSessionBusy},
		{"an unknown session", []chat.Decision{approve("c1")}, []sqltest.Response{chattest.Affected(0)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpRollback}, chat.ErrSessionNotFound},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never")), c.responses...)
			a, err := s.Resume(t.Context(), chattest.ContextID, chattest.SessionID, chat.Decisions{Decisions: c.decisions})
			if !errors.Is(err, c.want) || a != nil {
				t.Fatalf("Resume = %v, %v, want %v", a, err, c.want)
			}
			chattest.SameOps(t, rec, c.ops...)
		})
	}
	s, rec := chattest.Service(t)
	if _, err := s.Resume(t.Context(), chattest.ContextID, chattest.SessionID, chat.Decisions{}); !errors.Is(err, chat.ErrNoAgent) {
		t.Errorf("Resume with no agent = %v, want ErrNoAgent", err)
	}
	if _, err := s.Resume(t.Context(), chattest.ContextID, "x", chat.Decisions{}); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Resume with a malformed id = %v, want ErrValidation", err)
	}
	chattest.SameOps(t, rec)
}

func TestAnswer_AnInterruptingMessageDeniesThePendingCallsWithItsTextThenAnswersIt(t *testing.T) {
	turn, pending := stopRead(t)
	const text = "skip that, look south"
	seen := new(chattest.Requests)
	s, rec := chattest.ServiceWith(t, chattest.RecordingPolicy(t, 2, seen, chattest.TextReply(t, "Looking south.")), chattest.Script(
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(0), chattest.PendingRows(pending), chattest.Affected(1), chattest.QueuedRows(chattest.Interrupting(chattest.OwnID, text))},
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(turn)},
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Claimed(chattest.Interrupting(chattest.OwnID, text)), chattest.Committed(chattest.Interrupting(chattest.OwnID, text)), chattest.Released(),
	)...)
	ctx := web.WithRequestID(t.Context(), chattest.RequestID)
	a, msg, err := s.Begin(ctx, chattest.ContextID, chattest.SessionID, chat.SendMessage{Text: text, Interrupt: true})
	if err != nil || a == nil || msg != nil {
		t.Fatalf("Begin = %v, %+v, %v, want an answer", a, msg, err)
	}
	if got := chattest.CallsTo(rec, "UPDATE chat_session\nSET lease_holder = "); len(got) != 2 {
		t.Fatalf("lease takes = %d, want the message's take refused, then the take to decide", len(got))
	}
	if got := chattest.CallsTo(rec, "INSERT INTO chat_queued_message"); len(got) != 1 || got[0].Args[3] != true {
		t.Errorf("queue inserts = %+v, want the message queued as interrupting", got)
	}
	events, err := chattest.Answer(ctx, a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data.(chat.ToolResult).Output; got != `{"error":"the person denied the call","note":"skip that, look south"}` {
		t.Errorf("denied output = %s, want the denial with the message's text as its note", got)
	}
	if got := events[2].Data.(chat.MessageStarted); got != (chat.MessageStarted{ID: chattest.OwnID, Text: text}) {
		t.Errorf("message_started = %+v, want the interrupting message", got)
	}
	if got := chattest.CallsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the pending call is denied", len(got))
	}
	if calls := seen.Messages(); len(calls) != 1 || !reflect.DeepEqual(chattest.Roles(calls[0]), []string{"system", "user", "assistant", "tool", "user"}) || calls[0][4].Text != text {
		t.Errorf("model calls = %v, want one: the denial's output, then the message", calls)
	}
	d := chattest.CallsTo(rec, "UPDATE chat_interaction")[0].Args
	if d[0] != "deny" || d[1] != text || d[4] != chattest.RequestID || d[5] != nil || d[6] != pending.ID {
		t.Errorf("decision args = %v, want the denial with the message's text, the request's id, and no rule", d)
	}
	committed := outboxtest.Committed(t, rec)
	outboxtest.Want(t, committed[0], chat.ChatInteractionDecided.Type(), chattest.SessionID, chattest.RequestID, map[string]any{
		"session_id":  chattest.SessionID,
		"decision_id": d[2],
		"calls":       []any{map[string]any{"interaction_id": pending.ID, "tool": "read", "decision": "deny"}},
	})
	chattest.WantTakenWithTheirTurns(t, rec, []string{chattest.OwnID})
}

func TestAnswer_APlainMessageWhileCallsArePendingIsAnsweredOnceTheResumedAnswerSettles(t *testing.T) {
	turn, pending := stopRead(t)
	plain := chattest.Queued(chattest.QueuedID, "and the meadow?")
	seen := new(chattest.Requests)
	s, rec := chattest.ServiceWith(t, chattest.RecordingPolicy(t, 2, seen, chattest.TextReply(t, "Not read."), chattest.TextReply(t, "The meadow.")), chattest.Script(
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(0), chattest.QueuedRows(plain)},
		chattest.Opened(pending),
		[]sqltest.Response{chattest.SessionRows(chattest.SessionID), chattest.TurnRows(turn)},
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(1), chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.EventWritten(), chattest.EventWritten()},
		chattest.Waiting(plain), chattest.Committed(),
		chattest.Waiting(plain),
		chattest.Claimed(plain), chattest.Committed(plain), chattest.Released(),
	)...)
	a, msg, err := s.Begin(t.Context(), chattest.ContextID, chattest.SessionID, chat.SendMessage{Text: "and the meadow?"})
	if err != nil || a != nil || msg == nil || msg.ID != chattest.QueuedID || msg.Interrupt {
		t.Fatalf("Begin = %v, %+v, %v, want the plain message queued", a, msg, err)
	}
	if got := chattest.CallsTo(rec, "SELECT id, call_id"); len(got) != 0 {
		t.Errorf("pending reads = %d, want none for a plain message", len(got))
	}
	events, err := chattest.Answer(t.Context(), chattest.ResumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionDeny}))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := chattest.Started(t, events); !reflect.DeepEqual(got, []chat.MessageStarted{{ID: chattest.QueuedID, Text: "and the meadow?"}}) {
		t.Errorf("message_started = %+v, want the plain message once the resumed answer settles", got)
	}
	if calls := seen.Messages(); len(calls) != 2 || !reflect.DeepEqual(chattest.Roles(calls[0]), []string{"system", "user", "assistant", "tool"}) {
		t.Errorf("model calls = %v, want the resumed call without the plain message", calls)
	}
	chattest.WantTakenWithTheirTurns(t, rec, []string{chattest.QueuedID})
}
