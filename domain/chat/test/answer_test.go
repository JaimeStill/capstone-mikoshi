package chat_test

import (
	"context"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
)

const holderArg = 0

var occurrence = search.Occurrence{
	ItemID: "0190a5d1-7a2b-7c3d-8e4f-0000000000d1",
	Source: "output",
	Chunk:  search.ChunkKey{SourceTextSHA256: "ab", Chunker: 1, Index: 2},
	Span:   search.Span{Start: 3, End: 9},
}

func priorSearch(t *testing.T) string {
	t.Helper()
	out, err := json.Marshal(map[string]any{"hits": []any{map[string]any{
		"handle": "h1", "text": "the harbor", "occurrences": []search.Occurrence{occurrence},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	output, err := json.Marshal(string(out))
	if err != nil {
		t.Fatal(err)
	}
	return `[{"type":"message","role":"user","content":[{"type":"input_text","text":"harbor?"}]},` +
		`{"type":"function_call","call_id":"c0","name":"search","arguments":"{\"query\":\"harbor\"}"},` +
		`{"type":"function_call_output","call_id":"c0","output":` + string(output) + `}]`
}

const droppedID = "0190a5d1-7a2b-7c3d-8e4f-0000000000e3"

func TestAnswer_ToolRoundTripStreamsEventsAndCommitsATurnPerCall(t *testing.T) {
	opts := chattest.AgentPolicy(t, 4,
		chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "nope", Args: `{}`}),
		chattest.TextReply(t, "The harbor is north ", "[h1] [h9], again [h1]."),
	)
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(priorSearch(t)),
		chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Claimed(), chattest.Committed(),
		chattest.Released(),
	)...)
	a := chattest.BeginAnswer(t, s)
	events, err := chattest.Answer(web.WithRequestID(t.Context(), chattest.RequestID), a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventTextDelta, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data; got != (chat.MessageStarted{ID: chattest.OwnID, Text: chattest.Question}) {
		t.Errorf("message_started = %+v, want the person's message", got)
	}
	if got := events[1].Data.(chat.ToolCall); got.CallID != "c1" || got.Name != "nope" || got.Arguments != `{}` {
		t.Errorf("tool_call = %+v, want the model's call", got)
	}
	if got := events[2].Data.(chat.ToolResult); got.CallID != "c1" || !strings.Contains(got.Output, `"error"`) {
		t.Errorf("tool_result = %+v, want the unknown tool's error output", got)
	}
	if got := events[3].Data.(chat.TurnCommitted); got.Call != 1 || got.Citations == nil || len(got.Citations) != 0 {
		t.Errorf("first turn_committed = %+v, want call 1 with no citations", got)
	}
	cited := events[6].Data.(chat.TurnCommitted)
	wantCited := []chat.Citation{{Handle: "h1", Occurrences: []search.Occurrence{occurrence}}}
	if cited.Call != 2 || !reflect.DeepEqual(cited.Citations, wantCited) {
		t.Errorf("second turn_committed = %+v, want call 2 citing h1 once and dropping h9", cited)
	}

	take := chattest.CallsTo(rec, "UPDATE chat_session\nSET lease_holder = ")
	renew := chattest.CallsTo(rec, "UPDATE chat_session SET lease_expires_at")
	release := chattest.CallsTo(rec, "UPDATE chat_session SET lease_holder = NULL")
	if len(take) != 1 || len(renew) != 5 || len(release) != 1 {
		t.Fatalf("lease calls = %d takes, %d renewals, %d releases, want 1, one per model call, one per turn, and one at the end, 1", len(take), len(renew), len(release))
	}
	holder := take[0].Args[holderArg]
	for _, c := range append(renew, release...) {
		if c.Args[len(c.Args)-1] != holder {
			t.Errorf("%s holder = %v, want the take's %v", c.SQL, c.Args[len(c.Args)-1], holder)
		}
	}
	appends := chattest.CallsTo(rec, "INSERT INTO chat_turn")
	if len(appends) != 2 {
		t.Fatalf("appends = %d, want one turn per model call", len(appends))
	}
	committed := outboxtest.Committed(t, rec)
	if len(committed) != 2 {
		t.Fatalf("events committed = %d, want one per model call", len(committed))
	}
	for i, want := range []struct {
		tools     []string
		citations []chat.Citation
		text      string
	}{
		{[]string{"nope"}, []chat.Citation{}, ""},
		{[]string{}, wantCited, "The harbor is north [h1] [h9], again [h1]."},
	} {
		outboxtest.WantEnvelope(t, committed[i], chat.ChatTurnCommitted.Type(), chattest.ContextID, chattest.RequestID)
		var got chat.TurnCommittedData
		if err := json.Unmarshal(committed[i].Data, &got); err != nil {
			t.Fatal(err)
		}
		if got.SessionID != chattest.SessionID || got.Model != "served" || got.TookMS < 0 ||
			got.Usage != (chat.Usage{InputTokens: 10, OutputTokens: 5, TotalTokens: 15}) ||
			!reflect.DeepEqual(got.ToolCalls, want.tools) || !reflect.DeepEqual(got.Citations, want.citations) ||
			got.Text != want.text || got.Truncated {
			t.Errorf("event %d data = %+v, want call %d's account, its citations those of its turn_committed", i, got, i+1)
		}
	}
	var first chat.Items
	if err := json.Unmarshal([]byte(appends[0].Args[1].(string)), &first); err != nil {
		t.Fatal(err)
	}
	if len(first) != 3 || !strings.Contains(appends[0].Args[1].(string), "where is the harbor?") {
		t.Errorf("first turn = %s, want the person's message, the call, and its output", appends[0].Args[1])
	}
}

func TestAnswer_BeginRefusals(t *testing.T) {
	s, rec := chattest.Service(t)
	if _, _, err := s.Begin(t.Context(), chattest.ContextID, chattest.SessionID, chat.SendMessage{Text: "hi"}); !errors.Is(err, chat.ErrNoAgent) {
		t.Errorf("Begin with no agent = %v, want ErrNoAgent", err)
	}
	s, rec2 := chattest.ServiceWith(t, chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never")))
	if _, _, err := s.Begin(t.Context(), chattest.ContextID, chattest.SessionID, chat.SendMessage{Text: " \n"}); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Begin with an empty message = %v, want ErrValidation", err)
	}
	if _, _, err := s.Begin(t.Context(), chattest.ContextID, "x", chat.SendMessage{Text: "hi"}); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Begin with a malformed id = %v, want ErrValidation", err)
	}
	chattest.SameOps(t, rec)
	chattest.SameOps(t, rec2)
}

func TestAnswer_BeginOnAHeldSessionQueuesTheMessage(t *testing.T) {
	opts := chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never"))
	s, rec := chattest.ServiceWith(t, opts, chattest.Affected(1), chattest.Affected(0), chattest.QueuedRows(chattest.Queued(chattest.QueuedID, "and the meadow?")))
	a, msg, err := s.Begin(t.Context(), chattest.ContextID, chattest.SessionID, chat.SendMessage{Text: "and the meadow?"})
	if err != nil {
		t.Fatal(err)
	}
	if a != nil || msg == nil || *msg != chattest.Queued(chattest.QueuedID, "and the meadow?") {
		t.Fatalf("Begin = %v, %+v, want no answer and the queued message", a, msg)
	}
	chattest.SameOps(t, rec, begin, x, x, q, commit)
	calls := rec.Calls()
	if lock := calls[1]; !strings.HasPrefix(lock.SQL, "UPDATE chat_session SET active_at") || lock.Args[0] != chattest.SessionID || lock.Args[1] != chattest.ContextID {
		t.Errorf("first statement = %+v, want the session's row locked within its context", lock)
	}
	if take := calls[2]; !strings.HasPrefix(take.SQL, "UPDATE chat_session\nSET lease_holder = ") {
		t.Errorf("second statement = %s, want the lease's take", take.SQL)
	}
	insert := calls[3]
	if !strings.HasPrefix(insert.SQL, "INSERT INTO chat_queued_message") || insert.Args[1] != chattest.SessionID || insert.Args[2] != "and the meadow?" {
		t.Errorf("queuing = %+v, want the message queued on the session", insert)
	}
	if id, ok := insert.Args[0].(string); !ok || id == "" || id == chattest.SessionID {
		t.Errorf("minted id = %v, want a fresh UUID", insert.Args[0])
	}
}

func TestAnswer_BeginOnAMissingSession(t *testing.T) {
	opts := chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never"))
	s, rec := chattest.ServiceWith(t, opts, chattest.Affected(0))
	if _, _, err := s.Begin(t.Context(), chattest.ContextID, chattest.SessionID, chat.SendMessage{Text: "hi"}); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Begin on a missing session = %v, want ErrSessionNotFound", err)
	}
	chattest.SameOps(t, rec, begin, x, rollback)
}

func TestAnswer_EndsWithAnErrorEvent(t *testing.T) {
	cases := []struct {
		name     string
		maxCalls int
		replies  []aitest.Reply
		renew    int64
		lostAt   bool
		commits  int
		reads    int
		want     chat.Reason
	}{
		{"max calls", 1, []aitest.Reply{chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "nope", Args: `{}`})}, 1, false, 1, 1, chat.ReasonMaxCalls},
		{"model error", 2, []aitest.Reply{aitest.ErrorReply{Status: 500, Message: "loading"}}, 1, false, 0, 1, chat.ReasonModelError},
		{"model error after a committed call", 2, []aitest.Reply{
			chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "nope", Args: `{}`}),
			aitest.ErrorReply{Status: 500, Message: "loading"},
		}, 1, false, 1, 2, chat.ReasonModelError},
		{"lease lost", 2, []aitest.Reply{chattest.TextReply(t, "never")}, 0, false, 0, 0, chat.ReasonLeaseLost},
		{"lease lost at the commit", 2, []aitest.Reply{chattest.TextReply(t, "taken over")}, 1, true, 0, 1, chat.ReasonLeaseLost},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			responses := chattest.Script(chattest.Begun(), chattest.Read(), []sqltest.Response{chattest.Affected(c.renew)})
			if c.renew == 1 {
				responses = append(responses, chattest.QueuedRows(chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Affected(1))
			}
			if c.commits == 1 {
				responses = append(responses, chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question))...)
			}
			if c.lostAt {
				responses = append(responses, chattest.Affected(0))
			}
			if c.reads > c.commits {
				responses = append(responses, chattest.Claimed()...)
			}
			s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, c.maxCalls, c.replies...), append(responses, chattest.Affected(1))...)
			events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
			if err == nil {
				t.Fatal("Run = nil, want the answer's error")
			}
			last := events[len(events)-1]
			if f, ok := last.Data.(chat.Failure); last.Name != chat.EventError || !ok || f.Reason != c.want || f.Message == "" {
				t.Errorf("last event = %+v, want an error event with reason %s", last, c.want)
			}
			if got := chattest.CallsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
				t.Errorf("releases = %d, want 1", len(got))
			}
			if got := chattest.CallsTo(rec, "SELECT id, text, interrupt, queued_at"); len(got) != c.reads {
				t.Errorf("queue reads = %d, want one per renewal ahead of a call and none at the error's release", len(got))
			}
			if got := outboxtest.Committed(t, rec); len(got) != c.commits {
				t.Errorf("events committed = %d, want one per committed model call, %d", len(got), c.commits)
			}
			if got := chattest.CallsTo(rec, "DELETE FROM chat_queued_message"); len(got) != c.commits {
				t.Errorf("queue deletes = %d, want one per committed turn that took a message, %d, and none for the call that did not commit", len(got), c.commits)
			}
			if got := chattest.CallsTo(rec, "INSERT INTO chat_turn"); len(got) != c.commits {
				t.Errorf("appends = %d, want %d", len(got), c.commits)
			}
		})
	}
}

func TestAnswer_CancelledMidCallAppendsNoTurnAndReleases(t *testing.T) {
	gate := new(aitest.Gate)
	reply := chattest.TextReply(t, "never")
	reply.Hold, reply.HoldAfter = gate, 1
	s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, 2, reply), chattest.Script(
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)), []sqltest.Response{chattest.Affected(1)},
	)...)
	a := chattest.BeginAnswer(t, s)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	type result struct {
		events []chat.Event
		err    error
	}
	done := make(chan result, 1)
	go func() {
		events, err := chattest.Answer(ctx, a)
		done <- result{events, err}
	}()
	gate.Await(t, 1)
	cancel()
	r := <-done
	if !errors.Is(r.err, context.Canceled) {
		t.Errorf("Run = %v, want context.Canceled", r.err)
	}
	if got := chattest.Names(r.events); !reflect.DeepEqual(got, []string{chat.EventMessageStarted}) {
		t.Errorf("events = %v, want message_started alone, nothing after the cancel", got)
	}
	if got := chattest.CallsTo(rec, "INSERT INTO chat_turn"); len(got) != 0 {
		t.Errorf("appends = %d, want none for the unfinished call", len(got))
	}
	if got := outboxtest.Writes(rec); len(got) != 0 {
		t.Errorf("outbox writes = %d, want none for the unfinished call", len(got))
	}
	if got := chattest.CallsTo(rec, "DELETE FROM chat_queued_message"); len(got) != 0 {
		t.Errorf("queue deletes = %d, want none: the unfinished call's message stays queued", len(got))
	}
	if got := chattest.CallsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
		t.Errorf("releases = %d, want 1 though the run's context ended", len(got))
	}
	if err := a.Release(t.Context()); err != nil || len(chattest.CallsTo(rec, "UPDATE chat_session SET lease_holder = NULL")) != 1 {
		t.Errorf("a second Release = %v, want nil and no further release", err)
	}
}

func post(h http.Handler, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
	return rec
}

const messagesPath = chattest.SessionsPath + "/" + chattest.SessionID + "/messages"

func TestRoutes_MessageStreamsTheAnswer(t *testing.T) {
	h, _ := chattest.RoutesWith(t, chattest.AgentPolicy(t, 2, chattest.TextReply(t, "hello")), chattest.Script(
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(chattest.OwnID, "hi")), chattest.Committed(chattest.Queued(chattest.OwnID, "hi")), chattest.Released(),
	)...)
	res := post(h, messagesPath, `{"text":"hi"}`)
	if res.Code != http.StatusOK || res.Header().Get("Content-Type") != "text/event-stream" {
		t.Fatalf("status = %d, Content-Type %q (body %s), want a 200 event stream", res.Code, res.Header().Get("Content-Type"), res.Body)
	}
	dec := sse.NewDecoder(res.Body)
	var got []string
	var data []string
	for {
		e, err := dec.Next()
		if err != nil {
			break
		}
		got = append(got, e.Type)
		data = append(data, string(e.Data))
	}
	want := []string{chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	for i, d := range []string{`{"id":"` + chattest.OwnID + `","text":"hi"}`, `{"delta":"hello"}`, `{"call":1,"citations":[]}`, `{}`} {
		if data[i] != d {
			t.Errorf("%s data = %s, want %s", got[i], data[i], d)
		}
	}
}

func TestRoutes_MessageRefusals(t *testing.T) {
	h, _ := chattest.Routes(t)
	if res := post(h, messagesPath, `{"text":"hi"}`); res.Code != http.StatusServiceUnavailable {
		t.Errorf("no agent: status = %d, want 503", res.Code)
	}
	opts := chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never"))
	h, _ = chattest.RoutesWith(t, opts, chattest.Affected(0))
	if res := post(h, messagesPath, `{"text":"hi"}`); res.Code != http.StatusNotFound {
		t.Errorf("missing session: status = %d, want 404", res.Code)
	}
	h, rec := chattest.RoutesWith(t, opts)
	for name, c := range map[string]struct{ path, body string }{
		"empty message": {messagesPath, `{"text":""}`},
		"no body":       {messagesPath, ``},
		"unknown field": {messagesPath, `{"txt":"hi"}`},
		"malformed id":  {chattest.SessionsPath + "/x/messages", `{"text":"hi"}`},
		"malformed ctx": {"/contexts/x/sessions/" + chattest.SessionID + "/messages", `{"text":"hi"}`},
	} {
		if res := post(h, c.path, c.body); res.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400", name, res.Code)
		}
	}
	chattest.SameOps(t, rec)
}

func appended(t *testing.T, rec *sqltest.Recorder) []chat.Items {
	t.Helper()
	var out []chat.Items
	for _, c := range chattest.CallsTo(rec, "INSERT INTO chat_turn") {
		var items chat.Items
		if err := json.Unmarshal([]byte(c.Args[1].(string)), &items); err != nil {
			t.Fatal(err)
		}
		out = append(out, items)
	}
	return out
}

func userText(item protocol.Item) string {
	m, ok := item.(protocol.Message)
	if !ok || m.Role != protocol.RoleUser || len(m.Content) != 1 {
		return ""
	}
	if t, ok := m.Content[0].(protocol.InputText); ok {
		return t.Text
	}
	return ""
}

func TestAnswer_APlainMessageQueuedMidAnswerWaitsForTheAnswerToSettle(t *testing.T) {
	seen := new(chattest.Requests)
	opts := chattest.RecordingPolicy(t, 4, seen,
		chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "nope", Args: `{}`}),
		chattest.TextReply(t, "first answered"),
		chattest.TextReply(t, "meadow answered"),
	)
	plain := chattest.Queued(chattest.QueuedID, "and the meadow?")
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(),
		chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Waiting(plain), chattest.Committed(),
		chattest.Waiting(plain),
		chattest.Claimed(plain), chattest.Committed(plain),
		chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := chattest.Started(t, events); !reflect.DeepEqual(got, []chat.MessageStarted{{ID: chattest.OwnID, Text: chattest.Question}, {ID: chattest.QueuedID, Text: "and the meadow?"}}) {
		t.Errorf("message_started = %+v, want the plain message announced once the answer settles", got)
	}
	calls := seen.Messages()
	if len(calls) != 3 {
		t.Fatalf("model calls = %d, want 3", len(calls))
	}
	if got, want := chattest.Roles(calls[1]), []string{"system", "user", "assistant", "tool"}; !reflect.DeepEqual(got, want) {
		t.Errorf("second call's roles = %v, want %v: the plain message not taken ahead of it", got, want)
	}
	if got, want := chattest.Roles(calls[2]), []string{"system", "user", "assistant", "tool", "assistant", "user"}; !reflect.DeepEqual(got, want) || calls[2][5].Text != "and the meadow?" {
		t.Errorf("third call = %v, want the settled answer then the plain message", calls[2])
	}
	chattest.WantTakenWithTheirTurns(t, rec, []string{chattest.OwnID}, []string{chattest.QueuedID})
	if got := chattest.CallsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
		t.Errorf("releases = %d, want 1, once the queue is empty", len(got))
	}
}

func TestAnswer_AnInterruptingMessageIsTakenAtTheNextModelCallAheadOfEarlierPlainOnes(t *testing.T) {
	seen := new(chattest.Requests)
	opts := chattest.RecordingPolicy(t, 4, seen,
		chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "nope", Args: `{}`}),
		chattest.TextReply(t, "changed course"),
		chattest.TextReply(t, "meadow answered"),
	)
	plain := chattest.Queued(chattest.QueuedID, "and the meadow?")
	urgent := chattest.Interrupting(droppedID, "stop, look at the river")
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(),
		chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{chattest.Affected(1), chattest.QueuedRows(plain, urgent), chattest.Affected(1)}, chattest.Committed(urgent),
		chattest.Waiting(plain),
		chattest.Claimed(plain), chattest.Committed(plain),
		chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	wantStarted := []chat.MessageStarted{{ID: chattest.OwnID, Text: chattest.Question}, {ID: droppedID, Text: "stop, look at the river"}, {ID: chattest.QueuedID, Text: "and the meadow?"}}
	if got := chattest.Started(t, events); !reflect.DeepEqual(got, wantStarted) {
		t.Errorf("message_started = %+v, want the interrupting message at the next call and the plain one at settle: %+v", got, wantStarted)
	}
	calls := seen.Messages()
	if len(calls) != 3 {
		t.Fatalf("model calls = %d, want 3", len(calls))
	}
	if got, want := chattest.Roles(calls[1]), []string{"system", "user", "assistant", "tool", "user"}; !reflect.DeepEqual(got, want) || calls[1][4].Text != "stop, look at the river" {
		t.Errorf("second call = %v, want the interrupting message after the tool output", calls[1])
	}
	chattest.WantTakenWithTheirTurns(t, rec, []string{chattest.OwnID}, []string{droppedID}, []string{chattest.QueuedID})
	holder := chattest.CallsTo(rec, "UPDATE chat_session\nSET lease_holder = ")[0].Args[holderArg]
	marks := chattest.CallsTo(rec, "UPDATE chat_queued_message SET holder")
	wantMarks := [][]any{{holder, chattest.SessionID, chattest.OwnID}, {holder, chattest.SessionID, droppedID}, {holder, chattest.SessionID, chattest.QueuedID}}
	var gotMarks [][]any
	for _, m := range marks {
		gotMarks = append(gotMarks, m.Args)
	}
	if !reflect.DeepEqual(gotMarks, wantMarks) {
		t.Errorf("marks = %v, want each take to mark only the messages it took: %v", gotMarks, wantMarks)
	}
}

func TestAnswer_MessagesQueuedAsTheAnswerEndsStartTheNextTurnOnTheSameStream(t *testing.T) {
	seen := new(chattest.Requests)
	opts := chattest.RecordingPolicy(t, 1, seen, chattest.TextReply(t, "first"), chattest.TextReply(t, "second"))
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(),
		chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Waiting(chattest.Queued(chattest.QueuedID, "and the meadow?")),
		chattest.Claimed(chattest.Queued(chattest.QueuedID, "and the meadow?")), chattest.Committed(chattest.Queued(chattest.QueuedID, "and the meadow?")),
		chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	wantStarted := []chat.MessageStarted{{ID: chattest.OwnID, Text: chattest.Question}, {ID: chattest.QueuedID, Text: "and the meadow?"}}
	if got := chattest.Started(t, events); !reflect.DeepEqual(got, wantStarted) {
		t.Errorf("message_started = %+v, want each message once: %+v", got, wantStarted)
	}
	if got := events[5].Data.(chat.TurnCommitted); got.Call != 1 {
		t.Errorf("the next turn's turn_committed call = %d, want 1, its run's first call", got.Call)
	}
	calls := seen.Messages()
	if len(calls) != 2 {
		t.Fatalf("model calls = %d, want 2, one per run", len(calls))
	}
	if got, want := chattest.Roles(calls[1]), []string{"system", "user", "assistant", "user"}; !reflect.DeepEqual(got, want) || calls[1][3].Text != "and the meadow?" {
		t.Errorf("next run's call = %v, want the session so far then the queued message", calls[1])
	}
	turns := appended(t, rec)
	if len(turns) != 2 || userText(turns[1][0]) != "and the meadow?" {
		t.Errorf("turns = %v, want the next turn's input to hold the queued message", turns)
	}
	if got := chattest.CallsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
		t.Errorf("releases = %d, want 1, once the queue is empty", len(got))
	}
	if got := chattest.CallsTo(rec, "UPDATE chat_session\nSET lease_holder = "); len(got) != 1 {
		t.Errorf("takes = %d, want the one lease held across both runs", len(got))
	}
	chattest.WantTakenWithTheirTurns(t, rec, []string{chattest.OwnID}, []string{chattest.QueuedID})
}

func TestAnswer_ReleasesInTheTransactionThatFindsTheQueueEmpty(t *testing.T) {
	s, rec := chattest.ServiceWith(t, chattest.AgentPolicy(t, 1, chattest.TextReply(t, "done")), chattest.Script(
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil || chattest.Names(events)[len(events)-1] != chat.EventDone {
		t.Fatalf("Run = %v, %v, want done", chattest.Names(events), err)
	}
	calls := rec.Calls()
	last := calls[len(calls)-5:]
	ops := []sqltest.Op{last[0].Op, last[1].Op, last[2].Op, last[3].Op, last[4].Op}
	if !slices.Equal(ops, []sqltest.Op{begin, x, q, x, commit}) ||
		!strings.HasPrefix(last[1].SQL, "UPDATE chat_session SET lease_expires_at") ||
		!strings.HasPrefix(last[2].SQL, "SELECT id, text, interrupt, queued_at") ||
		!strings.HasPrefix(last[3].SQL, "UPDATE chat_session SET lease_holder = NULL") {
		t.Errorf("the end = %+v, want renew, read the queue, and release in one transaction", last)
	}
}

func TestAnswer_TakesADroppedStreamsMessageAheadOfItsOwn(t *testing.T) {
	seen := new(chattest.Requests)
	opts := chattest.RecordingPolicy(t, 1, seen, chattest.TextReply(t, "both"))
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(),
		chattest.Claimed(chattest.Queued(droppedID, "left behind"), chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Committed(chattest.Queued(droppedID, "left behind"), chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageStarted, chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := chattest.Names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	wantStarted := []chat.MessageStarted{{ID: droppedID, Text: "left behind"}, {ID: chattest.OwnID, Text: chattest.Question}}
	if got := chattest.Started(t, events); !reflect.DeepEqual(got, wantStarted) {
		t.Errorf("message_started = %+v, want the dropped message first: %+v", got, wantStarted)
	}
	calls := seen.Messages()
	if len(calls) != 1 || !reflect.DeepEqual(chattest.Roles(calls[0]), []string{"system", "user", "user"}) ||
		calls[0][1].Text != "left behind" || calls[0][2].Text != chattest.Question {
		t.Errorf("model call = %v, want the dropped message then the request's own", calls)
	}
	turns := appended(t, rec)
	if len(turns) != 1 || userText(turns[0][0]) != "left behind" || userText(turns[0][1]) != chattest.Question {
		t.Errorf("turn = %v, want both messages in its input, in order", turns)
	}
	chattest.WantTakenWithTheirTurns(t, rec, []string{droppedID, chattest.OwnID})
}

func TestRoutes_MessageToAHeldSessionIsAccepted(t *testing.T) {
	h, _ := chattest.RoutesWith(t, chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never")),
		chattest.Affected(1), chattest.Affected(0), chattest.QueuedRows(chattest.Queued(chattest.QueuedID, "hi")),
	)
	res := post(h, messagesPath, `{"text":"hi"}`)
	if res.Code != http.StatusAccepted {
		t.Fatalf("status = %d (body %s), want 202", res.Code, res.Body)
	}
	want := `{"id":"` + chattest.QueuedID + `","text":"hi","interrupt":false,"queued_at":"2026-11-28T12:00:00Z"}`
	if got := strings.TrimSpace(res.Body.String()); got != want {
		t.Errorf("body = %s, want the queued message %s", got, want)
	}
}

func TestRoutes_AnInterruptingMessageToAHeldSessionIsAcceptedFlagged(t *testing.T) {
	h, rec := chattest.RoutesWith(t, chattest.AgentPolicy(t, 1, chattest.TextReply(t, "never")),
		chattest.Affected(1), chattest.Affected(0), chattest.PendingRows(), chattest.QueuedRows(chattest.Interrupting(chattest.QueuedID, "stop")),
	)
	res := post(h, messagesPath, `{"text":"stop","interrupt":true}`)
	if res.Code != http.StatusAccepted {
		t.Fatalf("status = %d (body %s), want 202", res.Code, res.Body)
	}
	want := `{"id":"` + chattest.QueuedID + `","text":"stop","interrupt":true,"queued_at":"2026-11-28T12:00:00Z"}`
	if got := strings.TrimSpace(res.Body.String()); got != want {
		t.Errorf("body = %s, want the queued message flagged interrupt %s", got, want)
	}
	if got := chattest.CallsTo(rec, "INSERT INTO chat_queued_message"); len(got) != 1 || got[0].Args[3] != true {
		t.Errorf("queue inserts = %+v, want the message stored as interrupting", got)
	}
}

func TestAnswer_ACancelledCallsMessageStaysQueuedAndTheNextAnswerDeliversItFirst(t *testing.T) {
	gate := new(aitest.Gate)
	held := chattest.TextReply(t, "never")
	held.Hold, held.HoldAfter = gate, 1
	seen := new(chattest.Requests)
	s, rec := chattest.ServiceWith(t, chattest.RecordingPolicy(t, 2, seen, held, chattest.TextReply(t, "both")), chattest.Script(
		[]sqltest.Response{chattest.Affected(1), chattest.Affected(1), chattest.QueuedRows(chattest.Queued(droppedID, "left behind"))},
		chattest.Read(), chattest.Claimed(chattest.Queued(droppedID, "left behind")), []sqltest.Response{chattest.Affected(1)},
		chattest.Begun(), chattest.Read(), chattest.Claimed(chattest.Queued(droppedID, "left behind"), chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Committed(chattest.Queued(droppedID, "left behind"), chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Released(),
	)...)
	dropped, _, err := s.Begin(t.Context(), chattest.ContextID, chattest.SessionID, chat.SendMessage{Text: "left behind"})
	if err != nil || dropped == nil {
		t.Fatalf("Begin = %v, %v, want an answer", dropped, err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan []chat.Event, 1)
	go func() {
		events, _ := chattest.Answer(ctx, dropped)
		done <- events
	}()
	gate.Await(t, 1)
	cancel()
	if got := chattest.Started(t, <-done); !reflect.DeepEqual(got, []chat.MessageStarted{{ID: droppedID, Text: "left behind"}}) {
		t.Fatalf("dropped stream's message_started = %+v, want its own message", got)
	}
	if got := chattest.CallsTo(rec, "DELETE FROM chat_queued_message"); len(got) != 0 {
		t.Fatalf("queue deletes after the drop = %d, want none: its message stays queued", len(got))
	}

	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	wantStarted := []chat.MessageStarted{{ID: droppedID, Text: "left behind"}, {ID: chattest.OwnID, Text: chattest.Question}}
	if got := chattest.Started(t, events); !reflect.DeepEqual(got, wantStarted) {
		t.Errorf("next stream's message_started = %+v, want the dropped message announced again, then its own: %+v", got, wantStarted)
	}
	if calls := seen.Messages(); len(calls) != 2 || !reflect.DeepEqual(chattest.Roles(calls[1]), []string{"system", "user", "user"}) ||
		calls[1][1].Text != "left behind" || calls[1][2].Text != chattest.Question {
		t.Errorf("next model call = %v, want the dropped message then the request's own", calls)
	}
	turns := appended(t, rec)
	if len(turns) != 1 || userText(turns[0][0]) != "left behind" || userText(turns[0][1]) != chattest.Question {
		t.Errorf("turns = %v, want one turn holding the dropped message ahead of the request's own", turns)
	}
	chattest.WantTakenWithTheirTurns(t, rec, []string{droppedID, chattest.OwnID})
}

func modelLists(endpoint *aitest.Endpoint) int {
	n := 0
	for _, r := range endpoint.Requests() {
		if r.Path == "/v1/models" {
			n++
		}
	}
	return n
}

func eventModels(t *testing.T, rec *sqltest.Recorder) []string {
	t.Helper()
	var out []string
	for _, e := range outboxtest.Committed(t, rec) {
		var got chat.TurnCommittedData
		if err := json.Unmarshal(e.Data, &got); err != nil {
			t.Fatal(err)
		}
		out = append(out, got.Model)
	}
	return out
}

func TestAnswer_TheTurnEventCarriesTheServedModel(t *testing.T) {
	endpoint := aitest.Serve(t, aitest.Routes{
		ChatCompletions: chattest.ChatRoute(new(chattest.Requests),
			chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "nope", Args: `{}`}),
			chattest.ToolReply(t, chattest.ModelCall{ID: "c2", Name: "nope", Args: `{}`}),
			chattest.TextReply(t, "done"),
		),
		Models: func(_ context.Context, req aitest.ModelsRequest) aitest.Reply {
			if req.Arrival == 1 {
				return aitest.ErrorReply{Status: http.StatusServiceUnavailable, Message: "warming"}
			}
			return aitest.ModelsReply{Entries: []jsontext.Value{
				jsontext.Value(`{"id":"embedding","object":"model","root":"BAAI/bge-m3"}`),
				jsontext.Value(`{"id":"agent","object":"model","root":"openai/gpt-oss-120b"}`),
			}}
		},
	})
	s, rec := chattest.ServiceWith(t, chattest.EndpointPolicy(t, 4, endpoint), chattest.Script(
		chattest.Begun(), chattest.Read(),
		chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Claimed(), chattest.Committed(),
		chattest.Claimed(), chattest.Committed(),
		chattest.Released(),
	)...)
	if _, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s)); err != nil {
		t.Fatal(err)
	}
	want := []string{"served", "openai/gpt-oss-120b", "openai/gpt-oss-120b"}
	if got := eventModels(t, rec); !reflect.DeepEqual(got, want) {
		t.Errorf("turn events' models = %v, want the reported model while the list fails, then the configured model's root: %v", got, want)
	}
	if got := modelLists(endpoint); got != 2 {
		t.Errorf("model lists = %d, want 2: the failed one tried again, the root then kept", got)
	}
}

func TestAnswer_TheTurnEventKeepsTheReportedModelWithoutARoot(t *testing.T) {
	for name, models := range map[string]func(context.Context, aitest.ModelsRequest) aitest.Reply{
		"no models route": nil,
		"no root": func(context.Context, aitest.ModelsRequest) aitest.Reply {
			return aitest.ModelsReply{Entries: []jsontext.Value{jsontext.Value(`{"id":"agent","object":"model"}`)}}
		},
		"not listed": func(context.Context, aitest.ModelsRequest) aitest.Reply {
			return aitest.ModelsReply{Entries: []jsontext.Value{jsontext.Value(`{"id":"other","root":"elsewhere"}`)}}
		},
	} {
		t.Run(name, func(t *testing.T) {
			endpoint := aitest.Serve(t, aitest.Routes{
				ChatCompletions: chattest.ChatRoute(new(chattest.Requests), chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "nope", Args: `{}`}), chattest.TextReply(t, "done")),
				Models:          models,
			})
			s, rec := chattest.ServiceWith(t, chattest.EndpointPolicy(t, 4, endpoint), chattest.Script(
				chattest.Begun(), chattest.Read(),
				chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)), chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
				chattest.Claimed(), chattest.Committed(),
				chattest.Released(),
			)...)
			if _, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s)); err != nil {
				t.Fatal(err)
			}
			if got := eventModels(t, rec); !reflect.DeepEqual(got, []string{"served", "served"}) {
				t.Errorf("turn events' models = %v, want the model the response reports", got)
			}
			if got := modelLists(endpoint); got != 1 {
				t.Errorf("model lists = %d, want 1, its answer kept", got)
			}
		})
	}
}
