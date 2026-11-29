//go:build integration

package integration_test

import (
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"uuid"

	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/postgres/pgtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/integration"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

func decisionsOf(contextID, sessionID string) string {
	return sessionsOf(contextID) + "/" + sessionID + "/decisions"
}

func decide(t *testing.T, s *integration.Service, path string, decisions ...chat.Decision) []sse.Event {
	t.Helper()
	body, err := json.Marshal(chat.Decisions{Decisions: decisions})
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, s.URL()+path, strings.NewReader(string(body)))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST %s: %v", path, err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "text/event-stream" {
		b, _ := io.ReadAll(res.Body)
		t.Fatalf("POST %s = %d %q (%s), want a 200 event stream", path, res.StatusCode, res.Header.Get("Content-Type"), b)
	}
	events, err := stream{res: res, dec: sse.NewDecoder(res.Body)}.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	return events
}

func required(t *testing.T, events []sse.Event) []chat.Interaction {
	t.Helper()
	last := events[len(events)-1]
	if last.Type != chat.EventInteractionRequired {
		t.Fatalf("last event = %s %s, want interaction_required", last.Type, last.Data)
	}
	return decodeData[chat.InteractionRequired](t, last).Interactions
}

func readSession(t *testing.T, c *webtest.Client, contextID, sessionID string) chat.Transcript {
	t.Helper()
	return webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(contextID)+"/"+sessionID), http.StatusOK)
}

type decidedRow struct {
	decision, decisionID, requestID string
	note, ruleID, approver          *string
	decided                         bool
}

func interactionRow(t *testing.T, db *pgtest.Database, id string) decidedRow {
	t.Helper()
	var r decidedRow
	err := db.Pool.QueryRowContext(t.Context(),
		`SELECT decision, decision_id::text, request_id, note, rule_id::text, approver, decided_at IS NOT NULL FROM chat_interaction WHERE id = $1`, id,
	).Scan(&r.decision, &r.decisionID, &r.requestID, &r.note, &r.ruleID, &r.approver, &r.decided)
	if err != nil {
		t.Fatalf("read interaction %s: %v", id, err)
	}
	return r
}

func TestChat_AnAskStopsTheAnswerAndAFreshReplicaResumesItOnApproval(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "list", `{}`}),
		textReply(t, "Listed."),
		textReply(t, "And the meadow."),
	)
	first := integration.Start(t, agentOptions(db, endpoint))
	c := first.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "asks"))
	ask := addRule(t, c, ctx.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, ctx.ID)
	published := integration.Subscribe(t, chat.ChatInteractionDecided.Type(), chat.ChatTurnCommitted.Type(), chat.ChatRuleAdded.Type())

	st := openStream(t, t.Context(), first, messagesOf(ctx.ID, session.ID), "list it")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	want := []string{chat.EventMessageStarted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := eventNames(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	pending := required(t, events)
	if len(pending) != 1 || pending[0].CallID != "call-1" || pending[0].Name != "list" || pending[0].Arguments != `{}` {
		t.Fatalf("interactions = %+v, want the asked list call", pending)
	}
	if _, err := uuid.Parse(pending[0].ID); err != nil {
		t.Errorf("interaction id %q, want a UUID", pending[0].ID)
	}
	if got := readSession(t, c, ctx.ID, session.ID).Pending; !reflect.DeepEqual(got, pending) {
		t.Errorf("session read's pending = %+v, want the interaction_required list %+v", got, pending)
	}
	if leased(t, db, session.ID) {
		t.Error("leased after the stop, want released")
	}

	q := queueMessageTo(t, c, messagesOf(ctx.ID, session.ID), "and the meadow?")
	if got := len(modelCalls(endpoint)); got != 1 {
		t.Errorf("model calls after a message to a session with pending calls = %d, want 1: the message waits", got)
	}
	if leased(t, db, session.ID) {
		t.Error("a message to a session with pending calls took the lease")
	}
	c.Post(t, decisionsOf(ctx.ID, session.ID), chat.Decisions{Decisions: []chat.Decision{{CallID: "call-1", Decision: "approve"}, {CallID: "call-1", Decision: "deny"}}}).
		Expect(t, http.StatusBadRequest)

	first.Stop(t)
	fresh := integration.Start(t, agentOptions(db, endpoint))
	resumed := decide(t, fresh, decisionsOf(ctx.ID, session.ID), chat.Decision{CallID: "call-1", Decision: chat.DecisionApprove, Always: true})
	want = []string{
		chat.EventToolResult, chat.EventTurnCommitted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := eventNames(resumed); !reflect.DeepEqual(got, want) {
		t.Fatalf("resumed events = %v, want %v", got, want)
	}
	if got := decodeData[chat.ToolResult](t, resumed[0]); got.CallID != "call-1" || !strings.Contains(got.Output, `"items"`) {
		t.Errorf("tool_result = %+v, want the approved list's page", got)
	}
	if got := decodeData[chat.TurnCommitted](t, resumed[1]); got.Call != 0 {
		t.Errorf("first turn_committed = %+v, want call 0", got)
	}
	if got := decodeData[chat.MessageStarted](t, resumed[4]); got.ID != q.ID {
		t.Errorf("message_started = %+v, want the message queued while the call was pending, once the resumed answer settles", got)
	}
	if got := messageRoles(modelMessages(t, endpoint, 2)); !reflect.DeepEqual(got, []string{"system", "user", "assistant", "tool"}) {
		t.Errorf("resumed model call's roles = %v, want the approved output without the queued message", got)
	}
	if got := messageRoles(modelMessages(t, endpoint, 3)); !reflect.DeepEqual(got, []string{"system", "user", "assistant", "tool", "assistant", "user"}) {
		t.Errorf("settled answer's next model call's roles = %v, want the resumed answer, then the queued message", got)
	}

	read := readSession(t, fresh.Client(), ctx.ID, session.ID)
	if len(read.Pending) != 0 || len(read.Queued) != 0 || len(read.Turns) != 4 || leased(t, db, session.ID) {
		t.Errorf("after the resume: %d pending, %d queued, %d turns, leased %v, want none, none, 4, released", len(read.Pending), len(read.Queued), len(read.Turns), leased(t, db, session.ID))
	}
	row := interactionRow(t, db, pending[0].ID)
	if row.decision != "approve" || row.decisionID == "" || row.requestID == "" || !row.decided || row.ruleID == nil || row.approver != nil || row.note != nil {
		t.Errorf("interaction row = %+v, want approve with its decision id, request id, time, and rule, and no approver", row)
	}

	rules := webtest.Decode[chat.ContextRules](t, fresh.Client().Get(t, rulesOf(ctx.ID)), http.StatusOK)
	var allow *chat.Rule
	for i, r := range rules.Rules {
		if r.ID != ask.ID {
			allow = &rules.Rules[i]
		}
	}
	if allow == nil || allow.ID != *row.ruleID || allow.Tool != "list" || allow.Argument != "" || allow.Effect != agent.Allow {
		t.Fatalf("rules = %+v, want the ask and an allow on every list call, the row's rule", rules.Rules)
	}

	decided := published.AwaitType(t, chat.ChatInteractionDecided.Type(), session.ID)
	var data map[string]any
	if err := json.Unmarshal(decided.Data, &data); err != nil {
		t.Fatal(err)
	}
	wantData := map[string]any{
		"session_id":  session.ID,
		"decision_id": row.decisionID,
		"calls": []any{map[string]any{
			"interaction_id": pending[0].ID, "tool": "list", "decision": "approve", "rule_id": allow.ID,
		}},
	}
	if !reflect.DeepEqual(data, wantData) {
		t.Errorf("interaction.decided data = %s, want %v, never the arguments", decided.Data, wantData)
	}
	awaitTurns(t, published, ctx.ID, 4)
	for _, e := range published.Received() {
		if e.Type == chat.ChatRuleAdded.Type() && e.Subject == ctx.ID && strings.Contains(string(e.Data), allow.ID) {
			t.Errorf("rule.added for the always rule = %s, want none: the decided event names it", e.Data)
		}
	}
}

func awaitTurns(t *testing.T, published *integration.Stream, subject string, turns int) {
	t.Helper()
	committed := func() int {
		n := 0
		for _, e := range published.Received() {
			if e.Type == chat.ChatTurnCommitted.Type() && e.Subject == subject {
				n++
			}
		}
		return n
	}
	processtest.WaitFor(t, "every committed turn's event", func() bool { return committed() >= turns })
	if got := committed(); got != turns {
		t.Errorf("turn.committed events = %d, want %d: the stopped turn, the decided calls' turn, and the answers", got, turns)
	}
}

func TestChat_ADenialWithANoteResumesAndTheNextAskStopsAgain(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "list", `{}`}),
		toolReply(t, modelCall{"call-2", "list", `{"size":1}`}),
		textReply(t, "never"),
	)
	s := integration.Start(t, agentOptions(db, endpoint))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "denials"))
	addRule(t, c, ctx.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, ctx.ID)

	st := openStream(t, t.Context(), s, messagesOf(ctx.ID, session.ID), "list it")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	first := required(t, events)

	resumed := decide(t, s, decisionsOf(ctx.ID, session.ID), chat.Decision{CallID: "call-1", Decision: chat.DecisionDeny, Note: "not now"})
	want := []string{chat.EventToolResult, chat.EventTurnCommitted, chat.EventToolCall, chat.EventTurnCommitted, chat.EventInteractionRequired}
	if got := eventNames(resumed); !reflect.DeepEqual(got, want) {
		t.Fatalf("resumed events = %v, want %v", got, want)
	}
	if got := decodeData[chat.ToolResult](t, resumed[0]).Output; got != `{"error":"the person denied the call","note":"not now"}` {
		t.Errorf("denied output = %s, want the denial with its note", got)
	}
	second := required(t, resumed)
	if len(second) != 1 || second[0].CallID != "call-2" || second[0].ID == first[0].ID {
		t.Fatalf("second stop's interactions = %+v, want the second list call", second)
	}
	if got := readSession(t, c, ctx.ID, session.ID).Pending; !reflect.DeepEqual(got, second) {
		t.Errorf("session read's pending = %+v, want only the second ask", got)
	}
	row := interactionRow(t, db, first[0].ID)
	if row.decision != "deny" || row.note == nil || *row.note != "not now" || row.ruleID != nil {
		t.Errorf("first interaction = %+v, want the denial with its note and no rule", row)
	}
	if got := len(modelCalls(endpoint)); got != 2 {
		t.Errorf("model calls = %d, want 2", got)
	}
}

func TestChat_DecisionsRefusals(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t, toolReply(t, modelCall{"call-1", "list", `{}`}))
	s := integration.Start(t, agentOptions(db, endpoint))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "refused"))
	addRule(t, c, ctx.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, ctx.ID)
	path := decisionsOf(ctx.ID, session.ID)
	deny := chat.Decisions{Decisions: []chat.Decision{{CallID: "call-1", Decision: chat.DecisionDeny}}}

	if p := c.Post(t, path, deny).Problem(t, http.StatusConflict); p.Detail != chat.ErrNothingPending.Error() {
		t.Errorf("nothing pending: detail = %q, want %q", p.Detail, chat.ErrNothingPending.Error())
	}
	c.Post(t, decisionsOf(ctx.ID, uuid.NewV7().String()), deny).Expect(t, http.StatusNotFound)
	c.Post(t, decisionsOf(uuid.NewV7().String(), session.ID), deny).Expect(t, http.StatusNotFound)

	st := openStream(t, t.Context(), s, messagesOf(ctx.ID, session.ID), "list it")
	if _, err := st.rest(); err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	for name, body := range map[string]string{
		"no decisions":       `{"decisions":[]}`,
		"an unknown call":    `{"decisions":[{"call_id":"call-1","decision":"deny"},{"call_id":"call-9","decision":"deny"}]}`,
		"a decision twice":   `{"decisions":[{"call_id":"call-1","decision":"deny"},{"call_id":"call-1","decision":"deny"}]}`,
		"an unknown value":   `{"decisions":[{"call_id":"call-1","decision":"later"}]}`,
		"always on a denial": `{"decisions":[{"call_id":"call-1","decision":"deny","always":true}]}`,
		"a malformed body":   `{"decisions":`,
	} {
		if res := c.Post(t, path, body); res.Status != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400", name, res.Status)
		}
	}
	if _, err := db.Pool.ExecContext(t.Context(), `UPDATE chat_session SET lease_holder = 'other', lease_expires_at = now() + interval '1 hour' WHERE id = $1`, session.ID); err != nil {
		t.Fatal(err)
	}
	if p := c.Post(t, path, deny).Problem(t, http.StatusConflict); p.Detail != chat.ErrSessionBusy.Error() {
		t.Errorf("held lease: detail = %q, want %q", p.Detail, chat.ErrSessionBusy.Error())
	}
	if got := len(readSession(t, c, ctx.ID, session.ID).Pending); got != 1 {
		t.Errorf("pending after the refusals = %d, want the call still pending", got)
	}
}

func TestChat_AnInterruptingMessageDeniesThePendingCallsAndIsAnswered(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "list", `{}`}),
		textReply(t, "Looking at the meadow instead."),
	)
	s := integration.Start(t, agentOptions(db, endpoint))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "interrupt-pending"))
	addRule(t, c, ctx.ID, `{"tool":"list","effect":"ask"}`)
	session := createSession(t, c, ctx.ID)
	published := integration.Subscribe(t, chat.ChatInteractionDecided.Type())
	path := messagesOf(ctx.ID, session.ID)

	st := openStream(t, t.Context(), s, path, "list it")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)

	interrupted := openMessage(t, t.Context(), s, path, chat.SendMessage{Text: "never mind, the meadow", Interrupt: true})
	events, err = interrupted.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	want := []string{
		chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := eventNames(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := decodeData[chat.ToolResult](t, events[0]); got.CallID != "call-1" || got.Output != `{"error":"the person denied the call","note":"never mind, the meadow"}` {
		t.Errorf("tool_result = %+v, want the denial with the message's text as its note", got)
	}
	if got := decodeData[chat.MessageStarted](t, events[2]); got.Text != "never mind, the meadow" {
		t.Errorf("message_started = %+v, want the interrupting message", got)
	}
	if got := messageRoles(modelMessages(t, endpoint, 2)); !reflect.DeepEqual(got, []string{"system", "user", "assistant", "tool", "user"}) {
		t.Errorf("model call's roles = %v, want the denial's output, then the message", got)
	}
	row := interactionRow(t, db, pending[0].ID)
	if row.decision != "deny" || row.note == nil || *row.note != "never mind, the meadow" || row.decisionID == "" || row.requestID == "" || !row.decided || row.ruleID != nil {
		t.Errorf("interaction row = %+v, want the denial with the message's text, its decision id, request id, and time", row)
	}
	decided := published.AwaitType(t, chat.ChatInteractionDecided.Type(), session.ID)
	var data map[string]any
	if err := json.Unmarshal(decided.Data, &data); err != nil {
		t.Fatal(err)
	}
	wantData := map[string]any{
		"session_id":  session.ID,
		"decision_id": row.decisionID,
		"calls":       []any{map[string]any{"interaction_id": pending[0].ID, "tool": "list", "decision": "deny"}},
	}
	if !reflect.DeepEqual(data, wantData) {
		t.Errorf("interaction.decided data = %s, want %v", decided.Data, wantData)
	}
	read := readSession(t, c, ctx.ID, session.ID)
	if len(read.Pending) != 0 || len(read.Queued) != 0 || len(read.Turns) != 3 || leased(t, db, session.ID) {
		t.Errorf("after the interrupt: %d pending, %d queued, %d turns, leased %v, want none, none, 3, released", len(read.Pending), len(read.Queued), len(read.Turns), leased(t, db, session.ID))
	}
	c.Post(t, decisionsOf(ctx.ID, session.ID), chat.Decisions{Decisions: []chat.Decision{{CallID: "call-1", Decision: chat.DecisionApprove}}}).
		Expect(t, http.StatusConflict)
}
