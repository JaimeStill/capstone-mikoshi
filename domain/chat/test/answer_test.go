package chat_test

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-ai/format/completions"
	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
)

type modelCall struct {
	ID, Name, Args string
}

func frame(t *testing.T, delta map[string]any, finish any, usage any) aitest.Frame {
	t.Helper()
	c := map[string]any{
		"id":      "chatcmpl-1",
		"object":  "chat.completion.chunk",
		"model":   "served",
		"choices": []any{map[string]any{"index": 0, "delta": delta, "finish_reason": finish}},
	}
	if usage != nil {
		c["choices"] = []any{}
		c["usage"] = usage
	}
	b, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	return aitest.Frame{Data: string(b)}
}

func ending(t *testing.T, finish string) []aitest.Frame {
	return []aitest.Frame{
		frame(t, map[string]any{}, finish, nil),
		frame(t, nil, nil, map[string]any{"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}),
		{Data: "[DONE]"},
	}
}

func textReply(t *testing.T, texts ...string) aitest.RawReply {
	frames := []aitest.Frame{frame(t, map[string]any{"role": "assistant"}, nil, nil)}
	for _, text := range texts {
		frames = append(frames, frame(t, map[string]any{"content": text}, nil, nil))
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "stop")...)}
}

func toolReply(t *testing.T, calls ...modelCall) aitest.RawReply {
	frames := []aitest.Frame{frame(t, map[string]any{"role": "assistant"}, nil, nil)}
	for i, c := range calls {
		frames = append(frames, frame(t, map[string]any{"tool_calls": []any{map[string]any{
			"index": i, "id": c.ID, "type": "function",
			"function": map[string]any{"name": c.Name, "arguments": c.Args},
		}}}, nil, nil))
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "tool_calls")...)}
}

type requests struct {
	mu   sync.Mutex
	seen [][]aitest.ChatMessage
}

func (r *requests) Messages() [][]aitest.ChatMessage {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.seen)
}

func chatRoute(seen *requests, replies ...aitest.Reply) func(context.Context, aitest.ChatRequest) aitest.Reply {
	return func(_ context.Context, req aitest.ChatRequest) aitest.Reply {
		seen.mu.Lock()
		seen.seen = append(seen.seen, req.Messages)
		seen.mu.Unlock()
		return replies[min(req.Arrival, len(replies))-1]
	}
}

func agentPolicy(t *testing.T, maxCalls int, replies ...aitest.Reply) chat.Options {
	t.Helper()
	return recordingPolicy(t, maxCalls, new(requests), replies...)
}

func recordingPolicy(t *testing.T, maxCalls int, seen *requests, replies ...aitest.Reply) chat.Options {
	t.Helper()
	return endpointPolicy(t, maxCalls, aitest.Serve(t, aitest.Routes{ChatCompletions: chatRoute(seen, replies...)}))
}

func endpointPolicy(t *testing.T, maxCalls int, endpoint *aitest.Endpoint) chat.Options {
	t.Helper()
	client, err := ai.New(endpoint.URL(), http.DefaultClient, completions.New(completions.Options{}), ai.Options{})
	if err != nil {
		t.Fatal(err)
	}
	opts := policy
	opts.Agent, opts.Model, opts.Instructions, opts.MaxCalls, opts.MaxSubagents, opts.Lease = client, "agent", "Answer from the context.", maxCalls, 2, 5*time.Minute
	return opts
}

func roles(messages []aitest.ChatMessage) []string {
	var out []string
	for _, m := range messages {
		out = append(out, m.Role)
	}
	return out
}

const (
	ownID    = "0190a5d1-7a2b-7c3d-8e4f-0000000000e1"
	queuedID = "0190a5d1-7a2b-7c3d-8e4f-0000000000e2"
	question = "where is the harbor?"
)

func queuedRows(messages ...chat.QueuedMessage) sqltest.Response {
	r := sqltest.Response{Columns: []string{"id", "text", "interrupt", "queued_at"}}
	for _, m := range messages {
		r.Rows = append(r.Rows, []driver.Value{m.ID, m.Text, m.Interrupt, stamp})
	}
	return r
}

func queued(id, text string) chat.QueuedMessage {
	return chat.QueuedMessage{ID: id, Text: text, QueuedAt: stamp}
}

func interrupting(id, text string) chat.QueuedMessage {
	m := queued(id, text)
	m.Interrupt = true
	return m
}

func begun() []sqltest.Response {
	return []sqltest.Response{affected(1), affected(1), queuedRows(queued(ownID, question))}
}

func read(prior ...string) []sqltest.Response {
	return []sqltest.Response{sessionRows(sessionID), turnRows(prior...), heldRows()}
}

func claimed(messages ...chat.QueuedMessage) []sqltest.Response {
	if len(messages) == 0 {
		return []sqltest.Response{affected(1), queuedRows()}
	}
	return []sqltest.Response{affected(1), queuedRows(messages...), affected(int64(len(messages)))}
}

func waiting(messages ...chat.QueuedMessage) []sqltest.Response {
	return []sqltest.Response{affected(1), queuedRows(messages...)}
}

func released() []sqltest.Response {
	return []sqltest.Response{affected(1), queuedRows(), affected(1)}
}

func committed(took ...chat.QueuedMessage) []sqltest.Response {
	out := []sqltest.Response{affected(1)}
	if len(took) > 0 {
		out = append(out, affected(int64(len(took))))
	}
	return append(out, sessionRows(sessionID), affected(1), eventWritten())
}

func stopped(took ...chat.QueuedMessage) []sqltest.Response {
	out := []sqltest.Response{affected(1)}
	if len(took) > 0 {
		out = append(out, affected(int64(len(took))))
	}
	return append(out, sessionRows(sessionID), affected(1), affected(1), eventWritten(), eventWritten())
}

func opened(pending ...chat.Interaction) []sqltest.Response {
	return []sqltest.Response{affected(1), pendingRows(pending...), affected(1)}
}

func approving(turn string, pending chat.Interaction) []sqltest.Response {
	return []sqltest.Response{affected(1), pendingRows(pending), turnRows(turn), affected(1)}
}

func script(parts ...[]sqltest.Response) []sqltest.Response {
	var out []sqltest.Response
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func beginAnswer(t *testing.T, s *chat.Service) *chat.Answer {
	t.Helper()
	a, msg, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: question})
	if err != nil {
		t.Fatal(err)
	}
	if a == nil || msg != nil {
		t.Fatalf("Begin = %v, %+v, want an answer", a, msg)
	}
	return a
}

func answer(ctx context.Context, a *chat.Answer) ([]chat.Event, error) {
	var events []chat.Event
	err := a.Run(ctx, func(e chat.Event) { events = append(events, e) })
	return events, err
}

func names(events []chat.Event) []string {
	var out []string
	for _, e := range events {
		out = append(out, e.Name)
	}
	return out
}

func started(t *testing.T, events []chat.Event) []chat.MessageStarted {
	t.Helper()
	var out []chat.MessageStarted
	for _, e := range events {
		if e.Name == chat.EventMessageStarted {
			out = append(out, e.Data.(chat.MessageStarted))
		}
	}
	return out
}

func wantTakenWithTheirTurns(t *testing.T, rec *sqltest.Recorder, want ...[]string) {
	t.Helper()
	calls := rec.Calls()
	var got [][]string
	for i, c := range calls {
		if !strings.HasPrefix(c.SQL, "DELETE FROM chat_queued_message") {
			continue
		}
		var ids []string
		for _, a := range c.Args[1:] {
			ids = append(ids, a.(string))
		}
		got = append(got, ids)
		if i < 2 || i+2 >= len(calls) || calls[i-2].Op != sqltest.OpBegin || c.Args[0] != sessionID ||
			!strings.HasPrefix(calls[i-1].SQL, "UPDATE chat_session SET lease_expires_at") ||
			!strings.HasPrefix(calls[i+1].SQL, "UPDATE chat_session SET active_at") ||
			!strings.HasPrefix(calls[i+2].SQL, appending) {
			t.Errorf("queue delete at call %d is not the turn's transaction: renew, delete, touch, append", i)
		}
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("queue deletes = %v, want each turn's messages deleted with it: %v", got, want)
	}
}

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
	opts := agentPolicy(t, 4,
		toolReply(t, modelCall{ID: "c1", Name: "nope", Args: `{}`}),
		textReply(t, "The harbor is north ", "[h1] [h9], again [h1]."),
	)
	s, rec := serviceWith(t, opts, script(
		begun(), read(priorSearch(t)),
		claimed(queued(ownID, question)), committed(queued(ownID, question)),
		claimed(), committed(),
		released(),
	)...)
	a := beginAnswer(t, s)
	events, err := answer(web.WithRequestID(t.Context(), requestID), a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventTextDelta, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := events[0].Data; got != (chat.MessageStarted{ID: ownID, Text: question}) {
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

	take := callsTo(rec, "UPDATE chat_session\nSET lease_holder = ")
	renew := callsTo(rec, "UPDATE chat_session SET lease_expires_at")
	release := callsTo(rec, "UPDATE chat_session SET lease_holder = NULL")
	if len(take) != 1 || len(renew) != 5 || len(release) != 1 {
		t.Fatalf("lease calls = %d takes, %d renewals, %d releases, want 1, one per model call, one per turn, and one at the end, 1", len(take), len(renew), len(release))
	}
	holder := take[0].Args[holderArg]
	for _, c := range append(renew, release...) {
		if c.Args[len(c.Args)-1] != holder {
			t.Errorf("%s holder = %v, want the take's %v", c.SQL, c.Args[len(c.Args)-1], holder)
		}
	}
	appends := callsTo(rec, appending)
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
		outboxtest.WantEnvelope(t, committed[i], chat.ChatTurnCommitted.Type(), contextID, requestID)
		var got chat.TurnCommittedData
		if err := json.Unmarshal(committed[i].Data, &got); err != nil {
			t.Fatal(err)
		}
		if got.SessionID != sessionID || got.Model != "served" || got.TookMS < 0 ||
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
	s, rec := service(t)
	if _, _, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: "hi"}); !errors.Is(err, chat.ErrNoAgent) {
		t.Errorf("Begin with no agent = %v, want ErrNoAgent", err)
	}
	s, rec2 := serviceWith(t, agentPolicy(t, 1, textReply(t, "never")))
	if _, _, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: " \n"}); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Begin with an empty message = %v, want ErrValidation", err)
	}
	if _, _, err := s.Begin(t.Context(), contextID, "x", chat.SendMessage{Text: "hi"}); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Begin with a malformed id = %v, want ErrValidation", err)
	}
	sameOps(t, rec)
	sameOps(t, rec2)
}

func TestAnswer_BeginOnAHeldSessionQueuesTheMessage(t *testing.T) {
	opts := agentPolicy(t, 1, textReply(t, "never"))
	s, rec := serviceWith(t, opts, affected(1), affected(0), queuedRows(queued(queuedID, "and the meadow?")))
	a, msg, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: "and the meadow?"})
	if err != nil {
		t.Fatal(err)
	}
	if a != nil || msg == nil || *msg != queued(queuedID, "and the meadow?") {
		t.Fatalf("Begin = %v, %+v, want no answer and the queued message", a, msg)
	}
	sameOps(t, rec, begin, x, x, q, commit)
	calls := rec.Calls()
	if lock := calls[1]; !strings.HasPrefix(lock.SQL, "UPDATE chat_session SET active_at") || lock.Args[0] != "and the meadow?" || lock.Args[1] != sessionID || lock.Args[2] != contextID {
		t.Errorf("first statement = %+v, want the session's row locked within its context, with the name the message gives an unnamed session", lock)
	}
	if take := calls[2]; !strings.HasPrefix(take.SQL, "UPDATE chat_session\nSET lease_holder = ") {
		t.Errorf("second statement = %s, want the lease's take", take.SQL)
	}
	insert := calls[3]
	if !strings.HasPrefix(insert.SQL, "INSERT INTO chat_queued_message") || insert.Args[1] != sessionID || insert.Args[2] != "and the meadow?" {
		t.Errorf("queuing = %+v, want the message queued on the session", insert)
	}
	if id, ok := insert.Args[0].(string); !ok || id == "" || id == sessionID {
		t.Errorf("minted id = %v, want a fresh UUID", insert.Args[0])
	}
}

func TestAnswer_BeginOnAMissingSession(t *testing.T) {
	opts := agentPolicy(t, 1, textReply(t, "never"))
	s, rec := serviceWith(t, opts, affected(0))
	if _, _, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: "hi"}); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Begin on a missing session = %v, want ErrSessionNotFound", err)
	}
	sameOps(t, rec, begin, x, rollback)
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
		{"max calls", 1, []aitest.Reply{toolReply(t, modelCall{ID: "c1", Name: "nope", Args: `{}`})}, 1, false, 1, 1, chat.ReasonMaxCalls},
		{"model error", 2, []aitest.Reply{aitest.ErrorReply{Status: 500, Message: "loading"}}, 1, false, 0, 1, chat.ReasonModelError},
		{"model error after a committed call", 2, []aitest.Reply{
			toolReply(t, modelCall{ID: "c1", Name: "nope", Args: `{}`}),
			aitest.ErrorReply{Status: 500, Message: "loading"},
		}, 1, false, 1, 2, chat.ReasonModelError},
		{"lease lost", 2, []aitest.Reply{textReply(t, "never")}, 0, false, 0, 0, chat.ReasonLeaseLost},
		{"lease lost at the commit", 2, []aitest.Reply{textReply(t, "taken over")}, 1, true, 0, 1, chat.ReasonLeaseLost},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			responses := script(begun(), read(), []sqltest.Response{affected(c.renew)})
			if c.renew == 1 {
				responses = append(responses, queuedRows(queued(ownID, question)), affected(1))
			}
			if c.commits == 1 {
				responses = append(responses, committed(queued(ownID, question))...)
			}
			if c.lostAt {
				responses = append(responses, affected(0))
			}
			if c.reads > c.commits {
				responses = append(responses, claimed()...)
			}
			s, rec := serviceWith(t, agentPolicy(t, c.maxCalls, c.replies...), append(responses, affected(1))...)
			events, err := answer(t.Context(), beginAnswer(t, s))
			if err == nil {
				t.Fatal("Run = nil, want the answer's error")
			}
			last := events[len(events)-1]
			if f, ok := last.Data.(chat.Failure); last.Name != chat.EventError || !ok || f.Reason != c.want || f.Message == "" {
				t.Errorf("last event = %+v, want an error event with reason %s", last, c.want)
			}
			if got := callsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
				t.Errorf("releases = %d, want 1", len(got))
			}
			if got := callsTo(rec, "SELECT q.id, q.text, q.interrupt, q.queued_at, q.child_session_id"); len(got) != c.reads {
				t.Errorf("queue reads = %d, want one per renewal ahead of a call and none at the error's release", len(got))
			}
			if got := outboxtest.Committed(t, rec); len(got) != c.commits {
				t.Errorf("events committed = %d, want one per committed model call, %d", len(got), c.commits)
			}
			if got := callsTo(rec, "DELETE FROM chat_queued_message"); len(got) != c.commits {
				t.Errorf("queue deletes = %d, want one per committed turn that took a message, %d, and none for the call that did not commit", len(got), c.commits)
			}
			if got := callsTo(rec, appending); len(got) != c.commits {
				t.Errorf("appends = %d, want %d", len(got), c.commits)
			}
		})
	}
}

func TestAnswer_CancelledMidCallAppendsNoTurnAndReleases(t *testing.T) {
	gate := new(aitest.Gate)
	reply := textReply(t, "never")
	reply.Hold, reply.HoldAfter = gate, 1
	s, rec := serviceWith(t, agentPolicy(t, 2, reply), script(
		begun(), read(), claimed(queued(ownID, question)), []sqltest.Response{affected(1)},
	)...)
	a := beginAnswer(t, s)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	type result struct {
		events []chat.Event
		err    error
	}
	done := make(chan result, 1)
	go func() {
		events, err := answer(ctx, a)
		done <- result{events, err}
	}()
	gate.Await(t, 1)
	cancel()
	r := <-done
	if !errors.Is(r.err, context.Canceled) {
		t.Errorf("Run = %v, want context.Canceled", r.err)
	}
	if got := names(r.events); !reflect.DeepEqual(got, []string{chat.EventMessageStarted}) {
		t.Errorf("events = %v, want message_started alone, nothing after the cancel", got)
	}
	if got := callsTo(rec, appending); len(got) != 0 {
		t.Errorf("appends = %d, want none for the unfinished call", len(got))
	}
	if got := outboxtest.Writes(rec); len(got) != 0 {
		t.Errorf("outbox writes = %d, want none for the unfinished call", len(got))
	}
	if got := callsTo(rec, "DELETE FROM chat_queued_message"); len(got) != 0 {
		t.Errorf("queue deletes = %d, want none: the unfinished call's message stays queued", len(got))
	}
	if got := callsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
		t.Errorf("releases = %d, want 1 though the run's context ended", len(got))
	}
	if err := a.Release(t.Context()); err != nil || len(callsTo(rec, "UPDATE chat_session SET lease_holder = NULL")) != 1 {
		t.Errorf("a second Release = %v, want nil and no further release", err)
	}
}

func post(h http.Handler, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
	return rec
}

const messagesPath = sessionsPath + "/" + sessionID + "/messages"

func TestRoutes_MessageStreamsTheAnswer(t *testing.T) {
	h, _ := routesWith(t, agentPolicy(t, 2, textReply(t, "hello")), script(
		begun(), read(), claimed(queued(ownID, "hi")), committed(queued(ownID, "hi")), released(),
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
	for i, d := range []string{`{"id":"` + ownID + `","text":"hi"}`, `{"delta":"hello"}`, `{"call":1,"citations":[]}`, `{}`} {
		if data[i] != d {
			t.Errorf("%s data = %s, want %s", got[i], data[i], d)
		}
	}
}

func TestRoutes_MessageRefusals(t *testing.T) {
	h, _ := routes(t)
	if res := post(h, messagesPath, `{"text":"hi"}`); res.Code != http.StatusServiceUnavailable {
		t.Errorf("no agent: status = %d, want 503", res.Code)
	}
	opts := agentPolicy(t, 1, textReply(t, "never"))
	h, _ = routesWith(t, opts, affected(0))
	if res := post(h, messagesPath, `{"text":"hi"}`); res.Code != http.StatusNotFound {
		t.Errorf("missing session: status = %d, want 404", res.Code)
	}
	h, rec := routesWith(t, opts)
	for name, c := range map[string]struct{ path, body string }{
		"empty message": {messagesPath, `{"text":""}`},
		"no body":       {messagesPath, ``},
		"unknown field": {messagesPath, `{"txt":"hi"}`},
		"malformed id":  {sessionsPath + "/x/messages", `{"text":"hi"}`},
		"malformed ctx": {"/contexts/x/sessions/" + sessionID + "/messages", `{"text":"hi"}`},
	} {
		if res := post(h, c.path, c.body); res.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400", name, res.Code)
		}
	}
	sameOps(t, rec)
}

func appended(t *testing.T, rec *sqltest.Recorder) []chat.Items {
	t.Helper()
	var out []chat.Items
	for _, c := range callsTo(rec, appending) {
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
	seen := new(requests)
	opts := recordingPolicy(t, 4, seen,
		toolReply(t, modelCall{ID: "c1", Name: "nope", Args: `{}`}),
		textReply(t, "first answered"),
		textReply(t, "meadow answered"),
	)
	plain := queued(queuedID, "and the meadow?")
	s, rec := serviceWith(t, opts, script(
		begun(), read(),
		claimed(queued(ownID, question)), committed(queued(ownID, question)),
		waiting(plain), committed(),
		waiting(plain),
		claimed(plain), committed(plain),
		released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := started(t, events); !reflect.DeepEqual(got, []chat.MessageStarted{{ID: ownID, Text: question}, {ID: queuedID, Text: "and the meadow?"}}) {
		t.Errorf("message_started = %+v, want the plain message announced once the answer settles", got)
	}
	calls := seen.Messages()
	if len(calls) != 3 {
		t.Fatalf("model calls = %d, want 3", len(calls))
	}
	if got, want := roles(calls[1]), []string{"system", "user", "assistant", "tool"}; !reflect.DeepEqual(got, want) {
		t.Errorf("second call's roles = %v, want %v: the plain message not taken ahead of it", got, want)
	}
	if got, want := roles(calls[2]), []string{"system", "user", "assistant", "tool", "assistant", "user"}; !reflect.DeepEqual(got, want) || calls[2][5].Text != "and the meadow?" {
		t.Errorf("third call = %v, want the settled answer then the plain message", calls[2])
	}
	wantTakenWithTheirTurns(t, rec, []string{ownID}, []string{queuedID})
	if got := callsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
		t.Errorf("releases = %d, want 1, once the queue is empty", len(got))
	}
}

func TestAnswer_AnInterruptingMessageIsTakenAtTheNextModelCallAheadOfEarlierPlainOnes(t *testing.T) {
	seen := new(requests)
	opts := recordingPolicy(t, 4, seen,
		toolReply(t, modelCall{ID: "c1", Name: "nope", Args: `{}`}),
		textReply(t, "changed course"),
		textReply(t, "meadow answered"),
	)
	plain := queued(queuedID, "and the meadow?")
	urgent := interrupting(droppedID, "stop, look at the river")
	s, rec := serviceWith(t, opts, script(
		begun(), read(),
		claimed(queued(ownID, question)), committed(queued(ownID, question)),
		[]sqltest.Response{affected(1), queuedRows(plain, urgent), affected(1)}, committed(urgent),
		waiting(plain),
		claimed(plain), committed(plain),
		released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	wantStarted := []chat.MessageStarted{{ID: ownID, Text: question}, {ID: droppedID, Text: "stop, look at the river"}, {ID: queuedID, Text: "and the meadow?"}}
	if got := started(t, events); !reflect.DeepEqual(got, wantStarted) {
		t.Errorf("message_started = %+v, want the interrupting message at the next call and the plain one at settle: %+v", got, wantStarted)
	}
	calls := seen.Messages()
	if len(calls) != 3 {
		t.Fatalf("model calls = %d, want 3", len(calls))
	}
	if got, want := roles(calls[1]), []string{"system", "user", "assistant", "tool", "user"}; !reflect.DeepEqual(got, want) || calls[1][4].Text != "stop, look at the river" {
		t.Errorf("second call = %v, want the interrupting message after the tool output", calls[1])
	}
	wantTakenWithTheirTurns(t, rec, []string{ownID}, []string{droppedID}, []string{queuedID})
	holder := callsTo(rec, "UPDATE chat_session\nSET lease_holder = ")[0].Args[holderArg]
	marks := callsTo(rec, "UPDATE chat_queued_message SET holder")
	wantMarks := [][]any{{holder, sessionID, ownID}, {holder, sessionID, droppedID}, {holder, sessionID, queuedID}}
	var gotMarks [][]any
	for _, m := range marks {
		gotMarks = append(gotMarks, m.Args)
	}
	if !reflect.DeepEqual(gotMarks, wantMarks) {
		t.Errorf("marks = %v, want each take to mark only the messages it took: %v", gotMarks, wantMarks)
	}
}

func TestAnswer_MessagesQueuedAsTheAnswerEndsStartTheNextTurnOnTheSameStream(t *testing.T) {
	seen := new(requests)
	opts := recordingPolicy(t, 1, seen, textReply(t, "first"), textReply(t, "second"))
	s, rec := serviceWith(t, opts, script(
		begun(), read(),
		claimed(queued(ownID, question)), committed(queued(ownID, question)),
		waiting(queued(queuedID, "and the meadow?")),
		claimed(queued(queuedID, "and the meadow?")), committed(queued(queuedID, "and the meadow?")),
		released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	wantStarted := []chat.MessageStarted{{ID: ownID, Text: question}, {ID: queuedID, Text: "and the meadow?"}}
	if got := started(t, events); !reflect.DeepEqual(got, wantStarted) {
		t.Errorf("message_started = %+v, want each message once: %+v", got, wantStarted)
	}
	if got := events[5].Data.(chat.TurnCommitted); got.Call != 1 {
		t.Errorf("the next turn's turn_committed call = %d, want 1, its run's first call", got.Call)
	}
	calls := seen.Messages()
	if len(calls) != 2 {
		t.Fatalf("model calls = %d, want 2, one per run", len(calls))
	}
	if got, want := roles(calls[1]), []string{"system", "user", "assistant", "user"}; !reflect.DeepEqual(got, want) || calls[1][3].Text != "and the meadow?" {
		t.Errorf("next run's call = %v, want the session so far then the queued message", calls[1])
	}
	turns := appended(t, rec)
	if len(turns) != 2 || userText(turns[1][0]) != "and the meadow?" {
		t.Errorf("turns = %v, want the next turn's input to hold the queued message", turns)
	}
	if got := callsTo(rec, "UPDATE chat_session SET lease_holder = NULL"); len(got) != 1 {
		t.Errorf("releases = %d, want 1, once the queue is empty", len(got))
	}
	if got := callsTo(rec, "UPDATE chat_session\nSET lease_holder = "); len(got) != 1 {
		t.Errorf("takes = %d, want the one lease held across both runs", len(got))
	}
	wantTakenWithTheirTurns(t, rec, []string{ownID}, []string{queuedID})
}

func TestAnswer_ReleasesInTheTransactionThatFindsTheQueueEmpty(t *testing.T) {
	s, rec := serviceWith(t, agentPolicy(t, 1, textReply(t, "done")), script(
		begun(), read(), claimed(queued(ownID, question)), committed(queued(ownID, question)), released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil || names(events)[len(events)-1] != chat.EventDone {
		t.Fatalf("Run = %v, %v, want done", names(events), err)
	}
	calls := rec.Calls()
	last := calls[len(calls)-5:]
	ops := []sqltest.Op{last[0].Op, last[1].Op, last[2].Op, last[3].Op, last[4].Op}
	if !slices.Equal(ops, []sqltest.Op{begin, x, q, x, commit}) ||
		!strings.HasPrefix(last[1].SQL, "UPDATE chat_session SET lease_expires_at") ||
		!strings.HasPrefix(last[2].SQL, "SELECT q.id, q.text, q.interrupt, q.queued_at, q.child_session_id") ||
		!strings.HasPrefix(last[3].SQL, "UPDATE chat_session SET lease_holder = NULL") {
		t.Errorf("the end = %+v, want renew, read the queue, and release in one transaction", last)
	}
}

func TestAnswer_TakesADroppedStreamsMessageAheadOfItsOwn(t *testing.T) {
	seen := new(requests)
	opts := recordingPolicy(t, 1, seen, textReply(t, "both"))
	s, rec := serviceWith(t, opts, script(
		begun(), read(),
		claimed(queued(droppedID, "left behind"), queued(ownID, question)),
		committed(queued(droppedID, "left behind"), queued(ownID, question)),
		released(),
	)...)
	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{chat.EventMessageStarted, chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := names(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	wantStarted := []chat.MessageStarted{{ID: droppedID, Text: "left behind"}, {ID: ownID, Text: question}}
	if got := started(t, events); !reflect.DeepEqual(got, wantStarted) {
		t.Errorf("message_started = %+v, want the dropped message first: %+v", got, wantStarted)
	}
	calls := seen.Messages()
	if len(calls) != 1 || !reflect.DeepEqual(roles(calls[0]), []string{"system", "user", "user"}) ||
		calls[0][1].Text != "left behind" || calls[0][2].Text != question {
		t.Errorf("model call = %v, want the dropped message then the request's own", calls)
	}
	turns := appended(t, rec)
	if len(turns) != 1 || userText(turns[0][0]) != "left behind" || userText(turns[0][1]) != question {
		t.Errorf("turn = %v, want both messages in its input, in order", turns)
	}
	wantTakenWithTheirTurns(t, rec, []string{droppedID, ownID})
}

func TestRoutes_MessageToAHeldSessionIsAccepted(t *testing.T) {
	h, _ := routesWith(t, agentPolicy(t, 1, textReply(t, "never")),
		affected(1), affected(0), queuedRows(queued(queuedID, "hi")),
	)
	res := post(h, messagesPath, `{"text":"hi"}`)
	if res.Code != http.StatusAccepted {
		t.Fatalf("status = %d (body %s), want 202", res.Code, res.Body)
	}
	want := `{"id":"` + queuedID + `","text":"hi","interrupt":false,"queued_at":"2026-11-28T12:00:00Z"}`
	if got := strings.TrimSpace(res.Body.String()); got != want {
		t.Errorf("body = %s, want the queued message %s", got, want)
	}
}

func TestRoutes_AnInterruptingMessageToAHeldSessionIsAcceptedFlagged(t *testing.T) {
	h, rec := routesWith(t, agentPolicy(t, 1, textReply(t, "never")),
		affected(1), affected(0), pendingRows(), queuedRows(interrupting(queuedID, "stop")),
	)
	res := post(h, messagesPath, `{"text":"stop","interrupt":true}`)
	if res.Code != http.StatusAccepted {
		t.Fatalf("status = %d (body %s), want 202", res.Code, res.Body)
	}
	want := `{"id":"` + queuedID + `","text":"stop","interrupt":true,"queued_at":"2026-11-28T12:00:00Z"}`
	if got := strings.TrimSpace(res.Body.String()); got != want {
		t.Errorf("body = %s, want the queued message flagged interrupt %s", got, want)
	}
	if got := callsTo(rec, "INSERT INTO chat_queued_message"); len(got) != 1 || got[0].Args[3] != true {
		t.Errorf("queue inserts = %+v, want the message stored as interrupting", got)
	}
}

func TestAnswer_ACancelledCallsMessageStaysQueuedAndTheNextAnswerDeliversItFirst(t *testing.T) {
	gate := new(aitest.Gate)
	held := textReply(t, "never")
	held.Hold, held.HoldAfter = gate, 1
	seen := new(requests)
	s, rec := serviceWith(t, recordingPolicy(t, 2, seen, held, textReply(t, "both")), script(
		[]sqltest.Response{affected(1), affected(1), queuedRows(queued(droppedID, "left behind"))},
		read(), claimed(queued(droppedID, "left behind")), []sqltest.Response{affected(1)},
		begun(), read(), claimed(queued(droppedID, "left behind"), queued(ownID, question)),
		committed(queued(droppedID, "left behind"), queued(ownID, question)), released(),
	)...)
	dropped, _, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: "left behind"})
	if err != nil || dropped == nil {
		t.Fatalf("Begin = %v, %v, want an answer", dropped, err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan []chat.Event, 1)
	go func() {
		events, _ := answer(ctx, dropped)
		done <- events
	}()
	gate.Await(t, 1)
	cancel()
	if got := started(t, <-done); !reflect.DeepEqual(got, []chat.MessageStarted{{ID: droppedID, Text: "left behind"}}) {
		t.Fatalf("dropped stream's message_started = %+v, want its own message", got)
	}
	if got := callsTo(rec, "DELETE FROM chat_queued_message"); len(got) != 0 {
		t.Fatalf("queue deletes after the drop = %d, want none: its message stays queued", len(got))
	}

	events, err := answer(t.Context(), beginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	wantStarted := []chat.MessageStarted{{ID: droppedID, Text: "left behind"}, {ID: ownID, Text: question}}
	if got := started(t, events); !reflect.DeepEqual(got, wantStarted) {
		t.Errorf("next stream's message_started = %+v, want the dropped message announced again, then its own: %+v", got, wantStarted)
	}
	if calls := seen.Messages(); len(calls) != 2 || !reflect.DeepEqual(roles(calls[1]), []string{"system", "user", "user"}) ||
		calls[1][1].Text != "left behind" || calls[1][2].Text != question {
		t.Errorf("next model call = %v, want the dropped message then the request's own", calls)
	}
	turns := appended(t, rec)
	if len(turns) != 1 || userText(turns[0][0]) != "left behind" || userText(turns[0][1]) != question {
		t.Errorf("turns = %v, want one turn holding the dropped message ahead of the request's own", turns)
	}
	wantTakenWithTheirTurns(t, rec, []string{droppedID, ownID})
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
		ChatCompletions: chatRoute(new(requests),
			toolReply(t, modelCall{ID: "c1", Name: "nope", Args: `{}`}),
			toolReply(t, modelCall{ID: "c2", Name: "nope", Args: `{}`}),
			textReply(t, "done"),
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
	s, rec := serviceWith(t, endpointPolicy(t, 4, endpoint), script(
		begun(), read(),
		claimed(queued(ownID, question)), committed(queued(ownID, question)),
		claimed(), committed(),
		claimed(), committed(),
		released(),
	)...)
	if _, err := answer(t.Context(), beginAnswer(t, s)); err != nil {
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
				ChatCompletions: chatRoute(new(requests), toolReply(t, modelCall{ID: "c1", Name: "nope", Args: `{}`}), textReply(t, "done")),
				Models:          models,
			})
			s, rec := serviceWith(t, endpointPolicy(t, 4, endpoint), script(
				begun(), read(),
				claimed(queued(ownID, question)), committed(queued(ownID, question)),
				claimed(), committed(),
				released(),
			)...)
			if _, err := answer(t.Context(), beginAnswer(t, s)); err != nil {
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
