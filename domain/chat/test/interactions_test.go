package chat_test

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const interactionID = "0190a5d1-7a2b-7c3d-8e4f-0000000000b1"

var asked = chat.Interaction{ID: interactionID, CallID: "c1", Name: "read", Arguments: `{"item_id":"` + itemID + `"}`}

func pendingRows(pending ...chat.Interaction) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id", "call_id", "name", "arguments", "session_id", "context_id"}}
	for _, p := range pending {
		r.Rows = append(r.Rows, []driver.Value{p.ID, p.CallID, p.Name, p.Arguments, sessionID, contextID})
	}
	return r
}

func resumeAnswer(t *testing.T, s *chat.Service, decisions ...chat.Decision) *chat.Answer {
	t.Helper()
	a, err := s.Resume(web.WithRequestID(t.Context(), requestID), contextID, sessionID, chat.Decisions{Decisions: decisions})
	if err != nil {
		t.Fatal(err)
	}
	return a
}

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
	childCall := func(child, parentCall string, p chat.Interaction) []driver.Value {
		return []driver.Value{p.ID, "c1", p.Name, p.Arguments, child, targetID, parentCall}
	}
	pending := func() sqltest.Response {
		return sqltest.Response{
			Columns: []string{"id", "call_id", "name", "arguments", "session_id", "context_id", "parent_call_id"},
			Rows: [][]driver.Value{
				{asked.ID, "c1", asked.Name, asked.Arguments, sessionID, contextID, nil},
				childCall(childID, "b1", chat.Interaction{ID: "0190a5d1-7a2b-7c3d-8e4f-0000000000b2", Name: "read", Arguments: asked.Arguments}),
				childCall(childB, "b2", chat.Interaction{ID: "0190a5d1-7a2b-7c3d-8e4f-0000000000b3", Name: "read", Arguments: asked.Arguments}),
			},
		}
	}
	approve := func(call string) chat.Decision { return chat.Decision{CallID: call, Decision: chat.DecisionApprove} }
	one := func(call string) string { return turnJSON(t, callItem(call, "read", asked.Arguments)) }
	s, _ := serviceWith(t, agentPolicy(t, 1, textReply(t, "never")), affected(1), pending(), turnRows(one("c1")), turnRows(one("c1")), turnRows(one("c1")), affected(1))
	if _, err := s.Resume(t.Context(), contextID, sessionID, chat.Decisions{Decisions: []chat.Decision{approve("c1"), approve("b1/c1"), approve("b2/c1")}}); err != nil {
		t.Fatalf("Resume deciding c1, b1/c1, and b2/c1 apart = %v, want nil", err)
	}
	s, _ = serviceWith(t, agentPolicy(t, 1, textReply(t, "never")), affected(1), pending(), turnRows(one("c1")))
	if _, err := s.Resume(t.Context(), contextID, sessionID, chat.Decisions{Decisions: []chat.Decision{approve("c1")}}); !errors.Is(err, chat.ErrValidation) ||
		!strings.Contains(err.Error(), "b1/c1, b2/c1") {
		t.Errorf("Resume deciding c1 alone = %v, want the children's calls undecided", err)
	}
}

const decisionsPath = sessionsPath + "/" + sessionID + "/decisions"

func TestRoutes_DecisionsStreamTheResumedAnswer(t *testing.T) {
	turn := turnJSON(t, userItem(question), callItem("c1", "read", asked.Arguments))
	h, _ := routesWith(t, agentPolicy(t, 2, textReply(t, "Not read.")), script(
		opened(asked),
		read(turn),
		[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		claimed(), committed(), released(),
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
	opts := agentPolicy(t, 1, textReply(t, "never"))
	for name, c := range map[string]struct {
		responses []sqltest.Response
		body      string
		want      int
	}{
		"malformed body":     {nil, `{"decisions":`, http.StatusBadRequest},
		"unknown field":      {nil, `{"decision":[]}`, http.StatusBadRequest},
		"unknown decision":   {nil, `{"decisions":[{"call_id":"c1","decision":"later"}]}`, http.StatusBadRequest},
		"always on a denial": {nil, `{"decisions":[{"call_id":"c1","decision":"deny","always":true}]}`, http.StatusBadRequest},
		"no name":            {nil, `{"decisions":[{"decision":"deny"}]}`, http.StatusBadRequest},
		"undecided call":     {[]sqltest.Response{affected(1), pendingRows(asked)}, `{"decisions":[]}`, http.StatusBadRequest},
		"nothing pending":    {[]sqltest.Response{affected(1), pendingRows()}, `{"decisions":[{"call_id":"c1","decision":"deny"}]}`, http.StatusConflict},
		"held lease":         {[]sqltest.Response{affected(1), pendingRows(asked), affected(0)}, `{"decisions":[{"call_id":"c1","decision":"deny"}]}`, http.StatusConflict},
		"unknown session":    {[]sqltest.Response{affected(0)}, `{"decisions":[{"call_id":"c1","decision":"deny"}]}`, http.StatusNotFound},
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
		"no pending call":           {affected(1), affected(0), pendingRows(), queuedRows(interrupting(queuedID, "stop"))},
		"pending calls, held lease": {affected(1), affected(0), pendingRows(asked), affected(0), queuedRows(interrupting(queuedID, "stop"))},
	} {
		s, rec := serviceWith(t, agentPolicy(t, 1, textReply(t, "never")), c...)
		a, msg, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: "stop", Interrupt: true})
		if err != nil || a != nil || msg == nil || !msg.Interrupt || msg.ID != queuedID {
			t.Errorf("%s: Begin = %v, %+v, %v, want the message queued, flagged interrupt", name, a, msg, err)
		}
		if got := callsTo(rec, "UPDATE chat_interaction"); len(got) != 0 {
			t.Errorf("%s: decisions = %d, want none", name, len(got))
		}
	}
}

func TestAnswer_AnAskByAStoredRuleStopsTheAnswerWithItsPendingCall(t *testing.T) {
	opts := agentPolicy(t, 4, toolReply(t, modelCall{ID: "c1", Name: "read", Args: `{"item_id":"` + itemID + `"}`}), textReply(t, "never"))
	s, rec := serviceWith(t, opts, script(
		begun(), read(),
		claimed(queued(ownID, question)),
		[]sqltest.Response{pathRows(stepRule{Context: contextID, ID: ruleA, Tool: "read", Effect: agent.Ask})},
		stopped(queued(ownID, question)),
		[]sqltest.Response{affected(1)},
	)...)
	events, err := answer(web.WithRequestID(t.Context(), requestID), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageStarted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	required := events[3].Data.(chat.InteractionRequired)
	if len(required.Interactions) != 1 {
		t.Fatalf("interaction_required = %+v, want the one pending call", required)
	}
	got := required.Interactions[0]
	if _, err := uuid.Parse(got.ID); err != nil || got.CallID != "c1" || got.Name != "read" || got.Arguments != asked.Arguments {
		t.Errorf("interaction = %+v, want the read call with a minted id", got)
	}
	inserts := callsTo(rec, "INSERT INTO chat_interaction")
	if len(inserts) != 1 {
		t.Fatalf("interaction inserts = %d, want one, in the turn's transaction", len(inserts))
	}
	if a := inserts[0].Args; a[0] != got.ID || a[1] != sessionID || fmt.Sprint(a[2]) != "0" || a[3] != "c1" || a[4] != "read" || a[5] != asked.Arguments {
		t.Errorf("insert args = %v, want the event's interaction stored under the session", a)
	}
	if got := len(callsTo(rec, "SELECT q.id, q.text, q.interrupt, q.queued_at, q.child_session_id")); got != 1 {
		t.Errorf("queue reads = %d, want only the call's take: the stop reads no queue", got)
	}
	if got := callsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
		t.Errorf("releases = %d, want 1", len(got))
	}
	if got := callsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the asked read never runs", len(got))
	}
	committed := outboxtest.Committed(t, rec)
	if len(committed) != 2 || committed[0].Type != chat.ChatTurnCommitted.Type() {
		t.Fatalf("events committed = %+v, want the stopped turn's, then its wait's", committed)
	}
	if e := committed[1]; e.Type != "mikoshi.chat.interaction.required" || e.Subject != sessionID ||
		string(e.Data) != `{"session_id":"`+sessionID+`","calls":[{"interaction_id":"`+got.ID+`","tool":"read"}]}` {
		t.Errorf("the wait's event = %s about %s, %s, want the session's call by its id and tool, with no arguments", e.Type, e.Subject, e.Data)
	}
}

func askReadInContext() sqltest.Response {
	return pathRows(stepRule{Context: contextID, ID: ruleA, Tool: "read", Effect: agent.Ask}, stepRule{Context: contexts.Root, Depth: 1})
}

func stopRead(t *testing.T) (string, chat.Interaction) {
	t.Helper()
	s, rec := serviceWith(t, agentPolicy(t, 4, toolReply(t, modelCall{ID: "c1", Name: "read", Args: asked.Arguments})), script(
		begun(), read(), claimed(queued(ownID, question)), []sqltest.Response{askReadInContext()},
		stopped(queued(ownID, question)), []sqltest.Response{affected(1)},
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if got := events[len(events)-1]; got.Name != chat.EventInteractionRequired {
		t.Fatalf("last event = %+v, want interaction_required", got)
	}
	if got := callsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Fatalf("subtree walks = %d, want none: the read never runs before the decision", len(got))
	}
	turn := callsTo(rec, appending)[0].Args[1].(string)
	a := callsTo(rec, "INSERT INTO chat_interaction")[0].Args
	return turn, chat.Interaction{ID: a[0].(string), CallID: a[3].(string), Name: a[4].(string), Arguments: a[5].(string)}
}

func TestAnswer_AFreshServiceResumesAnApprovalFromTheStoredRowsAndAlwaysAllowsTheKeysValue(t *testing.T) {
	turn, pending := stopBound(t)
	g := newAgents([]aitest.Reply{textReply(t, "Started it."), textReply(t, "Saved it.")}, map[string][]aitest.Reply{harborTask: {textReply(t, findings)}})
	s, rec := serviceWith(t, g.policy(t, 4), script(
		approving(turn, pending),
		read(turn),
		[]sqltest.Response{contextOf(contexts.Root, "", "root", "explicit"), target(), pathRows()},
		childStarted(childID), waiting(),
		[]sqltest.Response{affected(1), ruleRows(ruleC, "start_subagent", "target", `["`+targetID+`"]`, agent.Allow), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		claimed(), committed(),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	a := resumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionApprove, Always: true})
	events, err := answerWith(web.WithRequestID(t.Context(), requestID), a, every(g.started(map[string]string{"c1": harborTask}), g.openAfter(map[int]string{1: harborTask})))
	if err != nil {
		t.Fatal(err)
	}
	events = slices.DeleteFunc(events, func(e chat.Event) bool { return agentOf(e) != "" })
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data.(chat.ToolResult); got.CallID != "c1" {
		t.Errorf("tool_result = %+v, want the approved call's", got)
	}
	if out := toolOutput(t, events); out.SubagentID != childID || out.Status != "running" {
		t.Errorf("output = %+v, want the approved call's output: the child's id, running", out)
	}
	if got := events[1].Data.(chat.TurnCommitted); got.Call != 0 || got.Citations == nil {
		t.Errorf("first turn_committed = %+v, want call 0, the decided calls' turn", got)
	}
	child := callsTo(rec, "INSERT INTO chat_session")
	if len(child) != 1 || child[0].Args[1] != targetID || child[0].Args[4] != "c1" {
		t.Fatalf("child inserts = %+v, want the approved call run once, over its target", child)
	}
	if child := g.requests(false); len(child) != 1 || child[0].Messages[1].Text != harborTask {
		t.Fatalf("child model calls = %v, want the approved call's sub-agent, given its instruction", child)
	}
	main := g.requests(true)
	if got := roles(main[0].Messages); !reflect.DeepEqual(got, []string{"system", "user", "assistant", "tool"}) {
		t.Errorf("resumed model call's roles = %v, want the stored turn and the approved call's output", got)
	}

	rule := callsTo(rec, "INSERT INTO chat_rule")
	if len(rule) != 1 || rule[0].Args[1] != contextID || rule[0].Args[2] != "start_subagent" || rule[0].Args[3] != "target" || rule[0].Args[4] != `["`+targetID+`"]` || rule[0].Args[5] != "allow" {
		t.Fatalf("rule inserts = %+v, want an allow on start_subagent's target at the session's context", rule)
	}
	decided := callsTo(rec, "UPDATE chat_interaction")
	if len(decided) != 1 {
		t.Fatalf("decision updates = %d, want 1", len(decided))
	}
	d := decided[0].Args
	decisionID, _ := d[2].(string)
	if _, err := uuid.Parse(decisionID); err != nil || d[0] != "approve" || d[1] != nil || d[4] != requestID || d[5] != ruleC || d[6] != pending.ID || d[7] != sessionID {
		t.Errorf("decision args = %v, want approve, no note, a minted decision id, the request id, the rule, and the interaction", d)
	}
	if at, ok := d[3].(time.Time); !ok || at.IsZero() || time.Since(at) > time.Minute {
		t.Errorf("decided at = %v, want the time the response was taken", d[3])
	}
	appends := callsTo(rec, appending)
	if len(appends) != 4 || appends[0].Args[0] != sessionID || appends[0].Args[2] != nil || appends[2].Args[0] != childID {
		t.Fatalf("appends = %+v, want the decided calls' turn, with no served model, the model call's, the child's, then the next model call's", appends)
	}
	var stored chat.Items
	if err := json.Unmarshal([]byte(appends[0].Args[1].(string)), &stored); err != nil || len(stored) != 1 {
		t.Errorf("decided turn = %s (%v), want the approved call's output alone", appends[0].Args[1], err)
	}

	committed := outboxtest.Committed(t, rec)
	types := make([]string, len(committed))
	for i, e := range committed {
		types[i] = e.Type
	}
	wantTypes := []string{chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type(), chat.ChatTurnCommitted.Type(), "mikoshi.item.created", "mikoshi.context.item.added", chat.ChatTurnCommitted.Type()}
	if !reflect.DeepEqual(types, wantTypes) {
		t.Fatalf("events committed = %v, want %v: no rule.added", types, wantTypes)
	}
	outboxtest.Want(t, committed[0], chat.ChatInteractionDecided.Type(), sessionID, requestID, map[string]any{
		"session_id":  sessionID,
		"decision_id": decisionID,
		"calls": []any{map[string]any{
			"interaction_id": pending.ID, "tool": "start_subagent", "decision": "approve", "rule_id": ruleC,
		}},
	})
	var call0 chat.TurnCommittedData
	if err := json.Unmarshal(committed[1].Data, &call0); err != nil {
		t.Fatal(err)
	}
	if call0.SessionID != sessionID || call0.Model != "" || len(call0.ToolCalls) != 0 || call0.Text != "" {
		t.Errorf("decided turn's event = %+v, want the session's turn with no model, calls, or text", call0)
	}
}

func TestAnswer_AlwaysOnAToolWithNoKeyAllowsTheWholeTool(t *testing.T) {
	turn, pending := stopRead(t)
	s, rec := serviceWith(t, agentPolicy(t, 4, textReply(t, "Read.")), script(
		approving(turn, pending),
		read(turn),
		[]sqltest.Response{askReadInContext(), subtree(), itemRows(itemID), chunkRows("the harbor lies north")},
		[]sqltest.Response{affected(1), ruleRows(ruleC, "read", "", "", agent.Allow), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		claimed(), committed(), released(),
	)...)
	if _, err := answer(t.Context(), resumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionApprove, Always: true})); err != nil {
		t.Fatal(err)
	}
	rule := callsTo(rec, "INSERT INTO chat_rule")
	if len(rule) != 1 || rule[0].Args[2] != "read" || rule[0].Args[3] != nil || rule[0].Args[4] != nil || rule[0].Args[5] != "allow" {
		t.Fatalf("rule inserts = %+v, want an allow on every call of read", rule)
	}
}

func TestAnswer_ADenialSendsTheNoteAndAResumedAnswerStopsAgainAtTheNextAsk(t *testing.T) {
	turn, pending := stopRead(t)
	next := `{"item_id":"` + itemB + `"}`
	s, rec := serviceWith(t, agentPolicy(t, 4, toolReply(t, modelCall{ID: "c2", Name: "read", Args: next})), script(
		opened(pending),
		read(turn),
		[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		claimed(),
		[]sqltest.Response{askReadInContext()},
		stopped(),
		[]sqltest.Response{affected(1)},
	)...)
	a := resumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionDeny, Note: "not that one"})
	events, err := answer(web.WithRequestID(t.Context(), requestID), a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data.(chat.ToolResult).Output; got != `{"error":"the person denied the call","note":"not that one"}` {
		t.Errorf("denied output = %s, want the denial with the note", got)
	}
	if got := events[4].Data.(chat.InteractionRequired).Interactions; len(got) != 1 || got[0].CallID != "c2" || got[0].Arguments != next {
		t.Errorf("interaction_required = %+v, want the second ask", got)
	}
	if got := callsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the denied call and the second ask never run", len(got))
	}
	if got := callsTo(rec, "INSERT INTO chat_rule"); len(got) != 0 {
		t.Errorf("rule inserts = %d, want none for a denial", len(got))
	}
	d := callsTo(rec, "UPDATE chat_interaction")[0].Args
	if d[0] != "deny" || d[1] != "not that one" || d[5] != nil {
		t.Errorf("decision args = %v, want the denial with its note and no rule", d)
	}
	committed := outboxtest.Committed(t, rec)
	outboxtest.Want(t, committed[0], chat.ChatInteractionDecided.Type(), sessionID, requestID, map[string]any{
		"session_id":  sessionID,
		"decision_id": d[2],
		"calls":       []any{map[string]any{"interaction_id": pending.ID, "tool": "read", "decision": "deny"}},
	})
	if got := callsTo(rec, "INSERT INTO chat_interaction"); len(got) != 1 || got[0].Args[3] != "c2" {
		t.Errorf("interaction inserts = %+v, want the second ask stored", got)
	}
}

func TestService_ResumeRefusals(t *testing.T) {
	held := turnRows(turnJSON(t, callItem("c1", "read", asked.Arguments), callItem("c2", "start_subagent", `{}`)))
	other := chat.Interaction{ID: "0190a5d1-7a2b-7c3d-8e4f-0000000000b2", CallID: "c2", Name: "start_subagent", Arguments: `{}`}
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
		{"a pending call undecided", []chat.Decision{approve("c1")}, []sqltest.Response{affected(1), pendingRows(asked, other), held}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"a call decided twice", []chat.Decision{approve("c1"), approve("c1")}, []sqltest.Response{affected(1), pendingRows(asked)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"a call not pending", []chat.Decision{approve("c1"), approve("c9")}, []sqltest.Response{affected(1), pendingRows(asked)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"no decisions", nil, []sqltest.Response{affected(1), pendingRows(asked)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"always on a call naming no key value", []chat.Decision{{CallID: "c2", Decision: chat.DecisionApprove, Always: true}}, []sqltest.Response{affected(1), pendingRows(other), held}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrValidation},
		{"nothing pending", []chat.Decision{approve("c1")}, []sqltest.Response{affected(1), pendingRows()}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}, chat.ErrNothingPending},
		{"a held lease", []chat.Decision{approve("c1")}, []sqltest.Response{affected(1), pendingRows(asked), held, affected(0)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpQuery, sqltest.OpExec, sqltest.OpRollback}, chat.ErrSessionBusy},
		{"an unknown session", []chat.Decision{approve("c1")}, []sqltest.Response{affected(0)}, []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpRollback}, chat.ErrSessionNotFound},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, rec := serviceWith(t, agentPolicy(t, 1, textReply(t, "never")), c.responses...)
			a, err := s.Resume(t.Context(), contextID, sessionID, chat.Decisions{Decisions: c.decisions})
			if !errors.Is(err, c.want) || a != nil {
				t.Fatalf("Resume = %v, %v, want %v", a, err, c.want)
			}
			sameOps(t, rec, c.ops...)
		})
	}
	s, rec := service(t)
	if _, err := s.Resume(t.Context(), contextID, sessionID, chat.Decisions{}); !errors.Is(err, chat.ErrNoAgent) {
		t.Errorf("Resume with no agent = %v, want ErrNoAgent", err)
	}
	if _, err := s.Resume(t.Context(), contextID, "x", chat.Decisions{}); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Resume with a malformed id = %v, want ErrValidation", err)
	}
	sameOps(t, rec)
}

func TestAnswer_AnInterruptingMessageDeniesThePendingCallsWithItsTextThenAnswersIt(t *testing.T) {
	turn, pending := stopRead(t)
	const text = "skip that, look south"
	seen := new(requests)
	s, rec := serviceWith(t, recordingPolicy(t, 2, seen, textReply(t, "Looking south.")), script(
		[]sqltest.Response{affected(1), affected(0), pendingRows(pending), affected(1), queuedRows(interrupting(ownID, text))},
		read(turn),
		[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		claimed(interrupting(ownID, text)), committed(interrupting(ownID, text)), released(),
	)...)
	ctx := web.WithRequestID(t.Context(), requestID)
	a, msg, err := s.Begin(ctx, contextID, sessionID, chat.SendMessage{Text: text, Interrupt: true})
	if err != nil || a == nil || msg != nil {
		t.Fatalf("Begin = %v, %+v, %v, want an answer", a, msg, err)
	}
	if got := callsTo(rec, "UPDATE chat_session\nSET lease_holder = "); len(got) != 2 {
		t.Fatalf("lease takes = %d, want the message's take refused, then the take to decide", len(got))
	}
	if got := callsTo(rec, "INSERT INTO chat_queued_message"); len(got) != 1 || got[0].Args[3] != true {
		t.Errorf("queue inserts = %+v, want the message queued as interrupting", got)
	}
	events, err := answer(ctx, a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data.(chat.ToolResult).Output; got != `{"error":"the person denied the call","note":"skip that, look south"}` {
		t.Errorf("denied output = %s, want the denial with the message's text as its note", got)
	}
	if got := events[2].Data.(chat.MessageStarted); got != (chat.MessageStarted{ID: ownID, Text: text}) {
		t.Errorf("message_started = %+v, want the interrupting message", got)
	}
	if got := callsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the pending call is denied", len(got))
	}
	if calls := seen.Messages(); len(calls) != 1 || !reflect.DeepEqual(roles(calls[0]), []string{"system", "user", "assistant", "tool", "user"}) || calls[0][4].Text != text {
		t.Errorf("model calls = %v, want one: the denial's output, then the message", calls)
	}
	d := callsTo(rec, "UPDATE chat_interaction")[0].Args
	if d[0] != "deny" || d[1] != text || d[4] != requestID || d[5] != nil || d[6] != pending.ID {
		t.Errorf("decision args = %v, want the denial with the message's text, the request's id, and no rule", d)
	}
	committed := outboxtest.Committed(t, rec)
	outboxtest.Want(t, committed[0], chat.ChatInteractionDecided.Type(), sessionID, requestID, map[string]any{
		"session_id":  sessionID,
		"decision_id": d[2],
		"calls":       []any{map[string]any{"interaction_id": pending.ID, "tool": "read", "decision": "deny"}},
	})
	wantTakenWithTheirTurns(t, rec, []string{ownID})
}

func TestAnswer_APlainMessageWhileCallsArePendingIsAnsweredOnceTheResumedAnswerSettles(t *testing.T) {
	turn, pending := stopRead(t)
	plain := queued(queuedID, "and the meadow?")
	seen := new(requests)
	s, rec := serviceWith(t, recordingPolicy(t, 2, seen, textReply(t, "Not read."), textReply(t, "The meadow.")), script(
		[]sqltest.Response{affected(1), affected(0), queuedRows(plain)},
		opened(pending),
		read(turn),
		[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		waiting(plain), committed(),
		waiting(plain),
		claimed(plain), committed(plain), released(),
	)...)
	a, msg, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: "and the meadow?"})
	if err != nil || a != nil || msg == nil || msg.ID != queuedID || msg.Interrupt {
		t.Fatalf("Begin = %v, %+v, %v, want the plain message queued", a, msg, err)
	}
	if got := callsTo(rec, "SELECT id, call_id"); len(got) != 0 {
		t.Errorf("pending reads = %d, want none for a plain message", len(got))
	}
	events, err := answer(t.Context(), resumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionDeny}))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := started(t, events); !reflect.DeepEqual(got, []chat.MessageStarted{{ID: queuedID, Text: "and the meadow?"}}) {
		t.Errorf("message_started = %+v, want the plain message once the resumed answer settles", got)
	}
	if calls := seen.Messages(); len(calls) != 2 || !reflect.DeepEqual(roles(calls[0]), []string{"system", "user", "assistant", "tool"}) {
		t.Errorf("model calls = %v, want the resumed call without the plain message", calls)
	}
	wantTakenWithTheirTurns(t, rec, []string{queuedID})
}

const facetsArgs = `{"query":"harbor","facets":[{"field":"source","op":"eq","value":"output"}]}`

func TestAnswer_AStoredSearchCallWithFacetsIsReplayedAsHistoryOnly(t *testing.T) {
	seen := new(requests)
	turn := turnJSON(t, userItem("harbor?"), callItem("c0", "search", facetsArgs),
		map[string]any{"type": "function_call_output", "call_id": "c0", "output": `{"hits":[]}`})
	s, rec := serviceWith(t, recordingPolicy(t, 2, seen, textReply(t, "Nothing found.")), script(
		begun(), read(turn),
		claimed(queued(ownID, question)), committed(queued(ownID, question)),
		released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	calls := seen.Messages()
	if len(calls) != 1 {
		t.Fatalf("model calls = %d, want 1", len(calls))
	}
	if got, want := roles(calls[0]), []string{"system", "user", "assistant", "tool", "user"}; !reflect.DeepEqual(got, want) || calls[0][3].Text != `{"hits":[]}` {
		t.Errorf("model call = %v, want the stored search call and its output as history, then the question", calls[0])
	}
	if got := callsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the stored call never runs again", len(got))
	}
}

func TestAnswer_AnApprovedSearchCallWithFacetsIsRefusedAsAnUnknownArgumentAndTheAnswerContinues(t *testing.T) {
	seen := new(requests)
	pending := chat.Interaction{ID: interactionID, CallID: "c1", Name: "search", Arguments: facetsArgs}
	turn := turnJSON(t, userItem(question), callItem("c1", "search", facetsArgs))
	s, rec := serviceWith(t, recordingPolicy(t, 2, seen, textReply(t, "I will search with filters.")), script(
		approving(turn, pending),
		read(turn),
		[]sqltest.Response{pathRows(stepRule{Context: contextID, ID: ruleA, Tool: "search", Effect: agent.Ask}, stepRule{Context: contexts.Root, Depth: 1})},
		[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
		claimed(), committed(), released(),
	)...)
	a := resumeAnswer(t, s, chat.Decision{CallID: "c1", Decision: chat.DecisionApprove})
	events, err := answer(web.WithRequestID(t.Context(), requestID), a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	refusal := events[0].Data.(chat.ToolResult)
	if refusal.CallID != "c1" || !strings.Contains(refusal.Output, "the parameters the tool declares") || !strings.Contains(refusal.Output, "unknown") || !strings.Contains(refusal.Output, "facets") {
		t.Errorf("tool_result = %+v, want the search's refusal of the unknown facets argument", refusal)
	}
	calls := seen.Messages()
	if len(calls) != 1 {
		t.Fatalf("model calls = %d, want 1", len(calls))
	}
	if got, want := roles(calls[0]), []string{"system", "user", "assistant", "tool"}; !reflect.DeepEqual(got, want) || calls[0][3].Text != refusal.Output {
		t.Errorf("resumed model call = %v, want the refusal as the call's output", calls[0])
	}
	if got := callsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
		t.Errorf("subtree walks = %d, want none: the refused search never runs", len(got))
	}
}

func besideAChilds(own chat.Interaction) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id", "call_id", "name", "arguments", "session_id", "context_id", "parent_call_id"}}
	r.Rows = [][]driver.Value{
		{own.ID, own.CallID, own.Name, own.Arguments, sessionID, contextID, nil},
		{childAskID, "k1", "read", readArgs, childID, targetID, "c1"},
	}
	return r
}

const twinAskID = "0190a5d1-7a2b-7c3d-8e4f-0000000000bc"

func byID(id, decision, note string) chat.Decision {
	return chat.Decision{ID: id, Decision: decision, Note: note}
}

func turnsRead(turns []string) []sqltest.Response {
	if turns == nil {
		return nil
	}
	return []sqltest.Response{turnRows(turns...)}
}

func decisionsBody(t *testing.T, decisions ...chat.Decision) string {
	t.Helper()
	b, err := json.Marshal(chat.Decisions{Decisions: decisions})
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestRoutes_ADecisionNamesOneCallOrIsRefusedWithEveryCallStillWaiting(t *testing.T) {
	likeAChilds := asking{id: ownAskID, call: "c1/k1", session: sessionID, context: contextID}
	startedAlike := asking{id: childBAskID, call: "k1", session: childB, context: targetID, parent: "c1"}
	twin := asking{id: twinAskID, call: "m1", session: sessionID, context: contextID}
	childTwin := asking{id: twinAskID, call: "k1", session: childID, context: targetID, parent: "c1"}
	const approve, deny = chat.DecisionApprove, chat.DecisionDeny
	inseparable := func(id, callID string) string {
		return `call "` + id + `" can't be approved, because another call in its agent's turn has the same call_id, "` + callID + `"; deny it by its id`
	}
	call := func(id, name string) map[string]any { return callItem(id, name, readArgs) }
	output := func(id string) map[string]any {
		return map[string]any{"type": "function_call_output", "call_id": id, "output": "{}"}
	}
	pair := turnJSON(t, call("m1", "read"), call("m1", "read"))
	for name, c := range map[string]struct {
		pending   []asking
		decisions []chat.Decision
		detail    string
		turns     []string
	}{
		"a shared call_id": {[]asking{likeAChilds, harborAsk}, []chat.Decision{{CallID: "c1/k1", Decision: approve}},
			`2 pending calls share the call_id "c1/k1"; decide each by its id`, nil},
		"a shared call_id beside an id": {[]asking{likeAChilds, harborAsk}, []chat.Decision{byID(ownAskID, deny, ""), {CallID: "c1/k1", Decision: approve}},
			`2 pending calls share the call_id "c1/k1"; decide each by its id`, nil},
		"two sub-agents' shared call_id": {[]asking{harborAsk, startedAlike}, []chat.Decision{{CallID: "c1/k1", Decision: deny}},
			`2 pending calls share the call_id "c1/k1"; decide each by its id`, nil},
		"one of two that share": {[]asking{likeAChilds, harborAsk}, []chat.Decision{byID(ownAskID, approve, "")},
			`calls ` + childAskID + ` are undecided`, []string{turnJSON(t, call("c1/k1", "read"))}},
		"two names of two calls": {[]asking{ownAsk, harborAsk}, []chat.Decision{{ID: ownAskID, CallID: "c1/k1", Decision: approve}, byID(childAskID, deny, "")},
			`id "` + ownAskID + `" and call_id "c1/k1" name different calls`, nil},
		"a call by each of its names": {[]asking{ownAsk, harborAsk}, []chat.Decision{byID(ownAskID, approve, ""), {CallID: "m1", Decision: deny}},
			`call "m1" is decided twice`, nil},
		"an id that waits no longer": {[]asking{ownAsk}, []chat.Decision{{ID: twinAskID, CallID: "m1", Decision: approve}},
			`call "` + twinAskID + `" is not pending`, nil},
		"one agent's pair approved": {[]asking{ownAsk, twin}, []chat.Decision{byID(ownAskID, approve, ""), byID(twinAskID, approve, "")},
			inseparable(ownAskID, "m1"), []string{pair}},
		"one agent's pair decided apart": {[]asking{ownAsk, twin}, []chat.Decision{byID(ownAskID, deny, ""), byID(twinAskID, approve, "")},
			inseparable(twinAskID, "m1"), []string{pair}},
		"one of a pair approved, the other undecided": {[]asking{ownAsk, twin}, []chat.Decision{byID(twinAskID, approve, "")},
			inseparable(twinAskID, "m1"), []string{pair}},
		"one of a pair denied, the other undecided": {[]asking{ownAsk, twin}, []chat.Decision{byID(ownAskID, deny, "")},
			`calls ` + twinAskID + ` are undecided`, nil},
		"a pair denied by its call_id": {[]asking{ownAsk, twin}, []chat.Decision{{CallID: "m1", Decision: deny}},
			`2 pending calls share the call_id "m1"; decide each by its id`, nil},
		"a sub-agent's pair decided apart": {[]asking{harborAsk, childTwin}, []chat.Decision{byID(childAskID, approve, ""), byID(twinAskID, deny, "")},
			inseparable(childAskID, "c1/k1"), []string{turnJSON(t, call("k1", "read"), call("k1", "read"))}},
		"a call beside one that ran before it": {[]asking{ownAsk}, []chat.Decision{byID(ownAskID, approve, "")},
			inseparable(ownAskID, "m1"), []string{turnJSON(t, call("m1", "search"), call("m1", "read"), output("m1"))}},
		"a call beside one that ran after it, by call_id": {[]asking{ownAsk}, []chat.Decision{{CallID: "m1", Decision: approve}},
			inseparable(ownAskID, "m1"), []string{turnJSON(t, call("m1", "read"), call("m1", "search"), output("m1"))}},
		"a sub-agent's call beside one that ran": {[]asking{harborAsk}, []chat.Decision{byID(childAskID, approve, "")},
			inseparable(childAskID, "c1/k1"), []string{turnJSON(t, call("k1", "search"), call("k1", "read"), output("k1"))}},
	} {
		h, rec := routesWith(t, agentPolicy(t, 1, textReply(t, "never")), append([]sqltest.Response{affected(1), asks(c.pending...)}, turnsRead(c.turns)...)...)
		res := serveJSON(h, http.MethodPost, decisionsPath, decisionsBody(t, c.decisions...))
		var got struct {
			Detail string `json:"detail"`
		}
		if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil || res.Code != http.StatusBadRequest || !strings.HasSuffix(got.Detail, ": "+c.detail) {
			t.Errorf("%s: %d %q (%v), want 400 and %q", name, res.Code, got.Detail, err, c.detail)
		}
		want := []sqltest.Op{sqltest.OpBegin, sqltest.OpExec, sqltest.OpQuery, sqltest.OpRollback}
		if c.turns != nil {
			want = slices.Insert(want, 3, sqltest.OpQuery)
		}
		sameOps(t, rec, want...)
	}
}

func TestService_DecisionsByIDTellApartCallsOfTwoAgentsThatShareACallID(t *testing.T) {
	reused := turnJSON(t, callItem("c1/k1", "read", readArgs), callItem("k1", "read", readArgs))
	likeAChilds := asking{id: ownAskID, call: "c1/k1", session: sessionID, context: contextID}
	startedAlike := asking{id: childBAskID, call: "k1", session: childB, context: targetID, parent: "c1"}
	for name, c := range map[string]struct {
		pending   []asking
		decisions []chat.Decision
	}{
		"the main agent's and a sub-agent's": {[]asking{likeAChilds, harborAsk}, []chat.Decision{byID(ownAskID, chat.DecisionApprove, ""), byID(childAskID, chat.DecisionDeny, "")}},
		"two sub-agents'":                    {[]asking{harborAsk, startedAlike}, []chat.Decision{byID(childBAskID, chat.DecisionApprove, ""), byID(childAskID, chat.DecisionDeny, "")}},
		"with both names":                    {[]asking{likeAChilds, harborAsk}, []chat.Decision{{ID: ownAskID, CallID: "c1/k1", Decision: chat.DecisionDeny}, {ID: childAskID, CallID: "c1/k1", Decision: chat.DecisionApprove}}},
	} {
		s, _ := serviceWith(t, agentPolicy(t, 1, textReply(t, "never")), affected(1), asks(c.pending...), turnRows(reused, reused), affected(1))
		if a, err := s.Resume(t.Context(), contextID, sessionID, chat.Decisions{Decisions: c.decisions}); err != nil || a == nil {
			t.Errorf("%s: Resume = %v, %v, want an answer", name, a, err)
		}
	}
}

func wantDenied(t *testing.T, events []chat.Event, agentID, callID, note string) {
	t.Helper()
	want := `{"error":"the person denied the call"}`
	if note != "" {
		b, err := json.Marshal(note)
		if err != nil {
			t.Fatal(err)
		}
		want = `{"error":"the person denied the call","note":` + string(b) + `}`
	}
	n := 0
	for _, e := range events {
		if r, ok := e.Data.(chat.ToolResult); ok && r.Agent == agentID && r.CallID == callID {
			n++
			if r.Output != want {
				t.Errorf("output of %s = %s, want %s: neither call runs", callID, r.Output, want)
			}
		}
	}
	if n != 2 {
		t.Errorf("outputs of %s = %d, want one for each of the two calls", callID, n)
	}
}

func TestAnswer_TwoCallsOfTheMainAgentWithOneCallIDAreDeniedTogetherAndTheAnswerGoesOn(t *testing.T) {
	const text = "neither of them"
	twin := asking{id: twinAskID, call: "m1", session: sessionID, context: contextID}
	pair := []sqltest.Response{affected(1), asks(ownAsk, twin), affected(1)}
	turn := turnJSON(t, userItem(question), callItem("m1", "read", readArgs), callItem("m1", "read", readArgs))
	for name, c := range map[string]struct {
		opening   []sqltest.Response
		decisions []chat.Decision
		message   []chat.QueuedMessage
		notes     []any
		want      string
	}{
		"different notes": {pair, []chat.Decision{byID(ownAskID, chat.DecisionDeny, "not this"), byID(twinAskID, chat.DecisionDeny, "nor this")}, nil, []any{"not this", "nor this"}, "not this\nnor this"},
		"one note twice":  {pair, []chat.Decision{byID(ownAskID, chat.DecisionDeny, "no"), byID(twinAskID, chat.DecisionDeny, "no")}, nil, []any{"no", "no"}, "no"},
		"one note":        {pair, []chat.Decision{byID(ownAskID, chat.DecisionDeny, ""), byID(twinAskID, chat.DecisionDeny, "no")}, nil, []any{nil, "no"}, "no"},
		"no note":         {pair, []chat.Decision{byID(ownAskID, chat.DecisionDeny, ""), byID(twinAskID, chat.DecisionDeny, "")}, nil, []any{nil, nil}, ""},
		"an interrupting message": {
			[]sqltest.Response{affected(1), affected(0), asks(ownAsk, twin), affected(1), queuedRows(interrupting(ownID, text))},
			nil, []chat.QueuedMessage{interrupting(ownID, text)}, []any{text, text}, text,
		},
	} {
		t.Run(name, func(t *testing.T) {
			s, rec := serviceWith(t, agentPolicy(t, 2, textReply(t, "Not read.")), script(
				c.opening, read(turn),
				[]sqltest.Response{affected(1), affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
				claimed(c.message...), committed(c.message...), released(),
			)...)
			var a *chat.Answer
			if c.decisions != nil {
				a = resumeAnswer(t, s, c.decisions...)
			} else {
				var err error
				if a, _, err = s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: text, Interrupt: true}); err != nil || a == nil {
					t.Fatalf("Begin = %v, %v, want an answer", a, err)
				}
			}
			events, err := answer(t.Context(), a)
			if err != nil {
				t.Fatal(err)
			}
			if got := names(events); got[len(got)-1] != chat.EventDone {
				t.Fatalf("events = %v, want the answer done", got)
			}
			wantDenied(t, events, "", "m1", c.want)
			decided := callsTo(rec, "UPDATE chat_interaction")
			if len(decided) != 2 || decided[0].Args[6] != ownAskID || decided[1].Args[6] != twinAskID {
				t.Fatalf("decisions = %+v, want each call's", decided)
			}
			for i, d := range decided {
				if d.Args[0] != "deny" || d.Args[1] != c.notes[i] {
					t.Errorf("decision %d = %v, want a denial with its own note, %v", i, d.Args, c.notes[i])
				}
			}
			if got := callsTo(rec, "WITH RECURSIVE down"); len(got) != 0 {
				t.Errorf("subtree walks = %d, want none: neither read runs", len(got))
			}
		})
	}
}

func TestAnswer_TwoCallsOfASubAgentWaitingForASlotWithOneCallIDAreDeniedTogether(t *testing.T) {
	g := newAgents(
		[]aitest.Reply{textReply(t, "Waiting."), textReply(t, "Done.")},
		map[string][]aitest.Reply{harborTask: {textReply(t, findings)}},
	)
	g.after[1] = harborTask
	opts := g.policy(t, 4)
	opts.MaxSubagents = 1
	recorded := sqltest.Response{Columns: []string{"call_id", "decision", "note"}, Rows: [][]driver.Value{{"k1", "deny", "not this"}, {"k1", "deny", "nor this"}}}
	s, rec := serviceWith(t, opts, script(
		begun(),
		[]sqltest.Response{sessionRows(sessionID), turnRows(), heldRows(held{id: childID, status: chat.ChildPaused, decision: decisionID})},
		[]sqltest.Response{recorded, childRun(chat.ChildPaused, "", false), childRow(childID),
			turnRows(turnJSON(t, userItem(harborTask), callItem("k1", "read", readArgs), callItem("k1", "read", readArgs)))},
		claimed(queued(ownID, question)),
		[]sqltest.Response{affected(1)},
		childCommitted(childID, false), []sqltest.Response{affected(1), queuedRows()},
		committed(queued(ownID, question)),
		childCommitted(childID, false), analysisSaved("harbor.md"), childEnded(),
		claimed(), delivering(), released(),
	)...)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	events, err := answerWith(ctx, beginAnswer(t, s), g.openAfter(map[int]string{1: harborTask}))
	if err != nil {
		t.Fatal(err)
	}
	wantDenied(t, events, childID, "k1", "not this\nnor this")
	if got := callsTo(rec, "UPDATE chat_session SET status = CAST"); len(got) != 1 || got[0].Args[0] != "finished" {
		t.Errorf("child ends = %+v, want the sub-agent finished: it takes its denials and goes on", got)
	}
}

func TestAnswer_ADeniedCallBesideOneThatRanUnderItsCallIDRunsNothingAndLeavesThatOutput(t *testing.T) {
	const ran, text = `{"hits":[]}`, "not that"
	output := map[string]any{"type": "function_call_output", "call_id": "m1", "output": ran}
	search, asked := callItem("m1", "search", `{"query":"harbor"}`), callItem("m1", "read", readArgs)
	for name, turn := range map[string]string{
		"ran first": turnJSON(t, userItem(question), search, asked, output),
		"ran last":  turnJSON(t, userItem(question), asked, search, output),
	} {
		for _, interrupt := range []bool{false, true} {
			seen := new(requests)
			opening := []sqltest.Response{affected(1), asks(ownAsk), affected(1)}
			var message []chat.QueuedMessage
			if interrupt {
				message = []chat.QueuedMessage{interrupting(ownID, text)}
				opening = []sqltest.Response{affected(1), affected(0), asks(ownAsk), affected(1), queuedRows(message...)}
			}
			s, rec := serviceWith(t, recordingPolicy(t, 2, seen, textReply(t, "Not read.")), script(
				opening, read(turn),
				[]sqltest.Response{affected(1), affected(1), sessionRows(sessionID), affected(1), eventWritten(), eventWritten()},
				claimed(message...), committed(message...), released(),
			)...)
			var a *chat.Answer
			if interrupt {
				var err error
				if a, _, err = s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: text, Interrupt: true}); err != nil || a == nil {
					t.Fatalf("%s: Begin = %v, %v, want an answer", name, a, err)
				}
			} else {
				a = resumeAnswer(t, s, byID(ownAskID, chat.DecisionDeny, text))
			}
			events, err := answer(t.Context(), a)
			if err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			var outputs []string
			for _, e := range events {
				if r, ok := e.Data.(chat.ToolResult); ok {
					outputs = append(outputs, r.Output)
				}
			}
			denied := `{"error":"the person denied the call","note":"` + text + `"}`
			if !slices.Equal(outputs, []string{denied}) {
				t.Errorf("%s, interrupt %v: outputs = %v, want the denial alone: nothing runs", name, interrupt, outputs)
			}
			calls := seen.Messages()
			if len(calls) != 1 {
				t.Fatalf("%s, interrupt %v: model calls = %d, want 1", name, interrupt, len(calls))
			}
			var told []string
			for _, m := range calls[0] {
				if m.Role == "tool" {
					told = append(told, m.Text)
				}
			}
			if !slices.Equal(told, []string{ran, denied}) {
				t.Errorf("%s, interrupt %v: the model reads outputs %v, want the first call's as it was, then the denial", name, interrupt, told)
			}
			if got := callsTo(rec, "UPDATE chat_interaction"); len(got) != 1 || got[0].Args[0] != "deny" || got[0].Args[6] != ownAskID {
				t.Errorf("%s, interrupt %v: decisions = %+v, want the waiting call's denial", name, interrupt, got)
			}
		}
	}
}
