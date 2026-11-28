package chat_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-ai/format/completions"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
)

const holderArg = 0

type modelCall struct {
	id, name, args string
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
			"index": i, "id": c.id, "type": "function",
			"function": map[string]any{"name": c.name, "arguments": c.args},
		}}}, nil, nil))
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "tool_calls")...)}
}

func agentPolicy(t *testing.T, maxCalls int, replies ...aitest.Reply) chat.Options {
	t.Helper()
	endpoint := aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(_ context.Context, req aitest.ChatRequest) aitest.Reply {
			return replies[min(req.Arrival, len(replies))-1]
		},
	})
	client, err := ai.New(endpoint.URL(), http.DefaultClient, completions.New(completions.Options{}), ai.Options{})
	if err != nil {
		t.Fatal(err)
	}
	opts := policy
	opts.Agent, opts.Model, opts.Instructions, opts.MaxCalls, opts.Lease = client, "agent", "Answer from the context.", maxCalls, 5*time.Minute
	return opts
}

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

func beginAnswer(t *testing.T, s *chat.Service) *chat.Answer {
	t.Helper()
	a, err := s.Begin(t.Context(), contextID, sessionID, "where is the harbor?")
	if err != nil {
		t.Fatal(err)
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

func TestAnswer_ToolRoundTripStreamsEventsAndCommitsATurnPerCall(t *testing.T) {
	opts := agentPolicy(t, 4,
		toolReply(t, modelCall{"c1", "nope", `{}`}),
		textReply(t, "The harbor is north ", "[h1] [h9], again [h1]."),
	)
	s, rec := serviceWith(t, opts,
		affected(1),
		sessionRows(sessionID), turnRows(priorSearch(t)),
		affected(1),
		sessionRows(sessionID), affected(1), eventWritten(),
		affected(1),
		sessionRows(sessionID), affected(1), eventWritten(),
		affected(1),
	)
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
	if got := events[0].Data; got != (chat.MessageStarted{Text: "where is the harbor?"}) {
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
	if len(take) != 1 || len(renew) != 2 || len(release) != 1 {
		t.Fatalf("lease calls = %d takes, %d renewals, %d releases, want 1, one per model call, 1", len(take), len(renew), len(release))
	}
	holder := take[0].Args[holderArg]
	for _, c := range append(renew, release...) {
		if c.Args[len(c.Args)-1] != holder {
			t.Errorf("%s holder = %v, want the take's %v", c.SQL, c.Args[len(c.Args)-1], holder)
		}
	}
	appends := callsTo(rec, "INSERT INTO chat_turn")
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
	if _, err := s.Begin(t.Context(), contextID, sessionID, "hi"); !errors.Is(err, chat.ErrNoAgent) {
		t.Errorf("Begin with no agent = %v, want ErrNoAgent", err)
	}
	s, rec2 := serviceWith(t, agentPolicy(t, 1, textReply(t, "never")))
	if _, err := s.Begin(t.Context(), contextID, sessionID, " \n"); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Begin with an empty message = %v, want ErrValidation", err)
	}
	if _, err := s.Begin(t.Context(), contextID, "x", "hi"); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Begin with a malformed id = %v, want ErrValidation", err)
	}
	sameOps(t, rec)
	sameOps(t, rec2)
}

func TestAnswer_BeginOnAHeldOrMissingSession(t *testing.T) {
	opts := agentPolicy(t, 1, textReply(t, "never"))
	s, _ := serviceWith(t, opts, affected(0), sessionRows(sessionID), affected(0), none())
	if _, err := s.Begin(t.Context(), contextID, sessionID, "hi"); !errors.Is(err, chat.ErrSessionBusy) {
		t.Errorf("Begin on a held session = %v, want ErrSessionBusy", err)
	}
	if _, err := s.Begin(t.Context(), contextID, sessionID, "hi"); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Begin on a missing session = %v, want ErrSessionNotFound", err)
	}
}

func TestAnswer_EndsWithAnErrorEvent(t *testing.T) {
	cases := []struct {
		name     string
		maxCalls int
		replies  []aitest.Reply
		renew    int64
		commits  int
		want     chat.Reason
	}{
		{"max calls", 1, []aitest.Reply{toolReply(t, modelCall{"c1", "nope", `{}`})}, 1, 1, chat.ReasonMaxCalls},
		{"model error", 2, []aitest.Reply{aitest.ErrorReply{Status: 500, Message: "loading"}}, 1, 0, chat.ReasonModelError},
		{"model error after a committed call", 2, []aitest.Reply{
			toolReply(t, modelCall{"c1", "nope", `{}`}),
			aitest.ErrorReply{Status: 500, Message: "loading"},
		}, 1, 1, chat.ReasonModelError},
		{"lease lost", 2, []aitest.Reply{textReply(t, "never")}, 0, 0, chat.ReasonLeaseLost},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			responses := []sqltest.Response{affected(1), sessionRows(sessionID), turnRows(), affected(c.renew)}
			for range c.commits {
				responses = append(responses, sessionRows(sessionID), affected(1), eventWritten(), affected(1))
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
			if got := outboxtest.Committed(t, rec); len(got) != c.commits {
				t.Errorf("events committed = %d, want one per committed model call, %d", len(got), c.commits)
			}
		})
	}
}

func TestAnswer_CancelledMidCallAppendsNoTurnAndReleases(t *testing.T) {
	gate := new(aitest.Gate)
	reply := textReply(t, "never")
	reply.Hold, reply.HoldAfter = gate, 1
	s, rec := serviceWith(t, agentPolicy(t, 2, reply),
		affected(1),
		sessionRows(sessionID), turnRows(),
		affected(1),
		affected(1),
	)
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
	if got := callsTo(rec, "INSERT INTO chat_turn"); len(got) != 0 {
		t.Errorf("appends = %d, want none for the unfinished call", len(got))
	}
	if got := outboxtest.Writes(rec); len(got) != 0 {
		t.Errorf("outbox writes = %d, want none for the unfinished call", len(got))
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
	h, _ := routesWith(t, agentPolicy(t, 2, textReply(t, "hello")),
		affected(1),
		sessionRows(sessionID), turnRows(),
		affected(1),
		sessionRows(sessionID), affected(1), eventWritten(),
		affected(1),
	)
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
	for i, d := range []string{`{"text":"hi"}`, `{"delta":"hello"}`, `{"call":1,"citations":[]}`, `{}`} {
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
	h, _ = routesWith(t, opts, affected(0), sessionRows(sessionID), affected(0), none())
	if res := post(h, messagesPath, `{"text":"hi"}`); res.Code != http.StatusConflict {
		t.Errorf("held session: status = %d, want 409", res.Code)
	}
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
