//go:build integration

package integration_test

import (
	"context"
	"encoding/json"
	"encoding/json/jsontext"
	"io"
	"maps"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"uuid"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/postgres/pgtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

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

func textReply(t *testing.T, text string) aitest.RawReply {
	frames := []aitest.Frame{
		frame(t, map[string]any{"role": "assistant"}, nil, nil),
		frame(t, map[string]any{"content": text}, nil, nil),
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "stop")...)}
}

func toolReply(t *testing.T, c modelCall) aitest.RawReply {
	frames := []aitest.Frame{
		frame(t, map[string]any{"role": "assistant"}, nil, nil),
		frame(t, map[string]any{"tool_calls": []any{map[string]any{
			"index": 0, "id": c.id, "type": "function",
			"function": map[string]any{"name": c.name, "arguments": c.args},
		}}}, nil, nil),
	}
	return aitest.RawReply{Frames: append(frames, ending(t, "tool_calls")...)}
}

func agentEndpoint(t *testing.T, replies ...aitest.Reply) *aitest.Endpoint {
	t.Helper()
	return aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(_ context.Context, req aitest.ChatRequest) aitest.Reply {
			return replies[min(req.Arrival, len(replies))-1]
		},
	})
}

func modelCalls(endpoint *aitest.Endpoint) []aitest.Request {
	var out []aitest.Request
	for _, r := range endpoint.Requests() {
		if r.Path == "/v1/chat/completions" {
			out = append(out, r)
		}
	}
	return out
}

func agentOptions(db *pgtest.Database, endpoint *aitest.Endpoint) integration.Options {
	return integration.Options{Database: db, Env: []string{"MIKOSHI_AGENT_BASE_URL=" + endpoint.URL()}}
}

func messagesOf(contextID, sessionID string) string {
	return sessionsOf(contextID) + "/" + sessionID + "/messages"
}

type stream struct {
	res *http.Response
	dec *sse.Decoder
}

func openStream(t *testing.T, ctx context.Context, s *integration.Service, path, text string) stream {
	t.Helper()
	return openMessage(t, ctx, s, path, chat.SendMessage{Text: text})
}

func openMessage(t *testing.T, ctx context.Context, s *integration.Service, path string, message chat.SendMessage) stream {
	t.Helper()
	body, err := json.Marshal(message)
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.URL()+path, strings.NewReader(string(body)))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST %s: %v", path, err)
	}
	t.Cleanup(func() { _ = res.Body.Close() })
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "text/event-stream" {
		b, _ := io.ReadAll(res.Body)
		t.Fatalf("POST %s = %d %q (%s), want a 200 event stream", path, res.StatusCode, res.Header.Get("Content-Type"), b)
	}
	return stream{res: res, dec: sse.NewDecoder(res.Body)}
}

func (st stream) next(t *testing.T) sse.Event {
	t.Helper()
	e, err := st.dec.Next()
	if err != nil {
		t.Fatalf("read the stream's next event: %v", err)
	}
	return e
}

func (st stream) rest() ([]sse.Event, error) {
	var out []sse.Event
	for {
		e, err := st.dec.Next()
		if err == io.EOF {
			return out, nil
		}
		if err != nil {
			return out, err
		}
		out = append(out, e)
	}
}

func eventNames(events []sse.Event) []string {
	var out []string
	for _, e := range events {
		out = append(out, e.Type)
	}
	return out
}

func decodeData[T any](t *testing.T, e sse.Event) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(e.Data, &v); err != nil {
		t.Fatalf("%s data %s: %v", e.Type, e.Data, err)
	}
	return v
}

func leased(t *testing.T, db *pgtest.Database, sessionID string) bool {
	t.Helper()
	return countRows(t, db, "SELECT count(*) FROM chat_session WHERE id = $1 AND lease_holder IS NOT NULL", sessionID) == 1
}

func turnCount(t *testing.T, db *pgtest.Database, sessionID string) int {
	t.Helper()
	return countRows(t, db, "SELECT count(*) FROM chat_turn WHERE session_id = $1", sessionID)
}

func TestChat_MessageStreamsAToolRoundTripWithCitations(t *testing.T) {
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "search", `{"query":"harbor","size":3}`}),
		textReply(t, "The harbor is north [h1], not [h99]."),
	)
	s := integration.Start(t, agentOptions(f.db, endpoint))
	session := createSession(t, s.Client(), c.shelf)
	published := integration.Subscribe(t, chat.ChatTurnCommitted.Type())

	st := openStream(t, t.Context(), s, messagesOf(c.shelf, session.ID), "where is the harbor?")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	want := []string{
		chat.EventMessageStarted, chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := eventNames(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := decodeData[chat.MessageStarted](t, events[0]); got.Text != "where is the harbor?" {
		t.Errorf("message_started = %+v, want the person's message", got)
	}
	if got := decodeData[chat.ToolCall](t, events[1]); got.Name != "search" || got.CallID != "call-1" {
		t.Errorf("tool_call = %+v, want the model's search call", got)
	}
	result := decodeData[chat.ToolResult](t, events[2])
	hits := decodeOutput[searchToolOutput](t, result.Output).Hits
	if len(hits) == 0 || hits[0].Handle != "h1" {
		t.Fatalf("tool_result = %s, want the search's hits from h1", result.Output)
	}
	if got := decodeData[chat.TurnCommitted](t, events[3]); got.Call != 1 || got.Citations == nil || len(got.Citations) != 0 {
		t.Errorf("first turn_committed = %s, want call 1 citing nothing", events[3].Data)
	}
	cited := decodeData[chat.TurnCommitted](t, events[5])
	if cited.Call != 2 || len(cited.Citations) != 1 || cited.Citations[0].Handle != "h1" ||
		!reflect.DeepEqual(cited.Citations[0].Occurrences, hits[0].Occurrences) {
		t.Errorf("second turn_committed = %s, want call 2 citing h1 with the hit's occurrences and dropping h99", events[5].Data)
	}
	if got := modelCalls(endpoint); len(got) != 2 {
		t.Errorf("model calls = %d, want 2", len(got))
	}

	var turns []event.Event
	processtest.WaitFor(t, "a turn event per model call", func() bool {
		turns = published.Received()
		return len(turns) >= 2
	})
	requestID := requestIDOf(t, st.res.Header)
	for i, want := range []struct {
		tools     []string
		citations []chat.Citation
		text      string
	}{
		{[]string{"search"}, []chat.Citation{}, ""},
		{[]string{}, cited.Citations, "The harbor is north [h1], not [h99]."},
	} {
		e := turns[i]
		wantExtensions := map[string]string{"layer": "mikoshi", "correlationid": requestID}
		if e.Type != chat.ChatTurnCommitted.Type() || e.Subject != c.shelf || e.Source != "mikoshi" || !maps.Equal(e.Extensions, wantExtensions) {
			t.Errorf("turn event %d = %s about %s from %s with %v, want %s about the context, extensions %v",
				i, e.Type, e.Subject, e.Source, e.Extensions, chat.ChatTurnCommitted.Type(), wantExtensions)
		}
		var got chat.TurnCommittedData
		if err := json.Unmarshal(e.Data, &got); err != nil {
			t.Fatalf("turn event %d data %s: %v", i, e.Data, err)
		}
		if got.SessionID != session.ID || got.Model != "served" || got.TookMS < 0 ||
			got.Usage != (chat.Usage{InputTokens: 10, OutputTokens: 5, TotalTokens: 15}) ||
			!reflect.DeepEqual(got.ToolCalls, want.tools) || !reflect.DeepEqual(got.Citations, want.citations) ||
			got.Text != want.text || got.Truncated {
			t.Errorf("turn event %d data = %s, want model call %d's account with its turn_committed citations", i, e.Data, i+1)
		}
	}
	if len(turns) != 2 {
		t.Errorf("turn events = %d, want one per model call", len(turns))
	}

	read := webtest.Decode[chat.Transcript](t, s.Client().Get(t, sessionsOf(c.shelf)+"/"+session.ID), http.StatusOK)
	if len(read.Turns) != 2 || len(read.Turns[0].Items) != 3 || len(read.Turns[1].Items) != 1 {
		t.Fatalf("transcript = %+v, want a turn per model call: the message, the call, and its output; then the answer", read.Turns)
	}
	if read.Turns[0].Citations == nil || len(read.Turns[0].Citations) != 0 || !reflect.DeepEqual(read.Turns[1].Citations, cited.Citations) {
		t.Errorf("read citations = %+v, %+v, want none, then the second turn_committed's %+v", read.Turns[0].Citations, read.Turns[1].Citations, cited.Citations)
	}
	if leased(t, f.db, session.ID) {
		t.Error("the session is still leased after done")
	}
	next := openStream(t, t.Context(), s, messagesOf(c.shelf, session.ID), "and the meadow?")
	if events, err := next.rest(); err != nil || eventNames(events)[len(events)-1] != chat.EventDone {
		t.Errorf("a second message = %v, %v, want an answer ending with done", eventNames(events), err)
	}
}

func TestChat_TheTurnEventCarriesTheServedModel(t *testing.T) {
	db := integration.Database(t)
	endpoint := aitest.Serve(t, aitest.Routes{
		ChatCompletions: func(context.Context, aitest.ChatRequest) aitest.Reply { return textReply(t, "hello") },
		Models: func(context.Context, aitest.ModelsRequest) aitest.Reply {
			return aitest.ModelsReply{Entries: []jsontext.Value{
				jsontext.Value(`{"id":"agent","object":"model","root":"openai/gpt-oss-120b"}`),
			}}
		},
	})
	s := integration.Start(t, agentOptions(db, endpoint))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "served"))
	session := createSession(t, c, ctx.ID)
	published := integration.Subscribe(t, chat.ChatTurnCommitted.Type())

	for _, text := range []string{"hi", "again"} {
		st := openStream(t, t.Context(), s, messagesOf(ctx.ID, session.ID), text)
		if events, err := st.rest(); err != nil || eventNames(events)[len(events)-1] != chat.EventDone {
			t.Fatalf("message %q = %v, %v, want an answer ending with done", text, eventNames(events), err)
		}
	}
	var turns []event.Event
	processtest.WaitFor(t, "a turn event per answer", func() bool {
		turns = published.Received()
		return len(turns) >= 2
	})
	for i, e := range turns {
		var got chat.TurnCommittedData
		if err := json.Unmarshal(e.Data, &got); err != nil {
			t.Fatalf("turn event %d data %s: %v", i, e.Data, err)
		}
		if e.Subject != ctx.ID || got.Model != "openai/gpt-oss-120b" {
			t.Errorf("turn event %d = about %s, model %q, want about %s, the agent alias's root", i, e.Subject, got.Model, ctx.ID)
		}
	}
	if lists := len(endpoint.Requests()) - len(modelCalls(endpoint)); lists != 1 {
		t.Errorf("model lists = %d, want 1 across both answers", lists)
	}
}

func TestChat_MessageRefusals(t *testing.T) {
	plain := integration.Start(t, integration.Options{})
	ctx := createContext(t, plain.Client(), explicit(contexts.Root, "unconfigured"))
	session := createSession(t, plain.Client(), ctx.ID)
	plain.Client().Post(t, messagesOf(ctx.ID, session.ID), chat.SendMessage{Text: "hi"}).Expect(t, http.StatusServiceUnavailable)
	webtest.Decode[chat.Transcript](t, plain.Client().Get(t, sessionsOf(ctx.ID)+"/"+session.ID), http.StatusOK)

	db := integration.Database(t)
	s := integration.Start(t, agentOptions(db, agentEndpoint(t, textReply(t, "never"))))
	c := s.Client()
	ctx = createContext(t, c, explicit(contexts.Root, "refusals"))
	session = createSession(t, c, ctx.ID)
	c.Post(t, messagesOf(ctx.ID, session.ID), chat.SendMessage{Text: " "}).Expect(t, http.StatusBadRequest)
	c.Post(t, messagesOf(ctx.ID, "x"), chat.SendMessage{Text: "hi"}).Expect(t, http.StatusBadRequest)
	c.Post(t, messagesOf("x", session.ID), chat.SendMessage{Text: "hi"}).Expect(t, http.StatusBadRequest)
	c.Post(t, messagesOf(ctx.ID, uuid.NewV7().String()), chat.SendMessage{Text: "hi"}).Expect(t, http.StatusNotFound)
	c.Post(t, messagesOf(uuid.NewV7().String(), session.ID), chat.SendMessage{Text: "hi"}).Expect(t, http.StatusNotFound)
	if n := turnCount(t, db, session.ID); n != 0 || leased(t, db, session.ID) {
		t.Errorf("after the refusals: %d turns, leased %v, want none and free", n, leased(t, db, session.ID))
	}
}

func TestChat_AnExpiredLeaseIsTaken(t *testing.T) {
	db := integration.Database(t)
	s := integration.Start(t, agentOptions(db, agentEndpoint(t, textReply(t, "taken"))))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "expired"))
	session := createSession(t, c, ctx.ID)

	exec(t, db.Pool, "UPDATE chat_session SET lease_holder = 'dead-replica', lease_expires_at = now() - interval '1 second' WHERE id = $1", session.ID)
	taken := openStream(t, t.Context(), s, messagesOf(ctx.ID, session.ID), "third")
	if events, err := taken.rest(); err != nil || events[len(events)-1].Type != chat.EventDone {
		t.Errorf("message over an expired lease = %v, %v, want an answer ending with done", eventNames(events), err)
	}
	if leased(t, db, session.ID) {
		t.Error("the session is still leased after the answer over the expired lease")
	}
}

func TestChat_ClientDisconnectAppendsNoTurnAndReleasesTheLease(t *testing.T) {
	gate := new(aitest.Gate)
	held := textReply(t, "never")
	held.Hold, held.HoldAfter = gate, 1
	db := integration.Database(t)
	s := integration.Start(t, agentOptions(db, agentEndpoint(t, held)))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "disconnect"))
	session := createSession(t, c, ctx.ID)

	reqCtx, cancel := context.WithCancel(t.Context())
	st := openStream(t, reqCtx, s, messagesOf(ctx.ID, session.ID), "hello")
	if e := st.next(t); e.Type != chat.EventMessageStarted {
		t.Fatalf("first event = %s, want message_started", e.Type)
	}
	gate.Await(t, 1)
	if !leased(t, db, session.ID) {
		t.Fatal("the session is not leased while its answer runs")
	}
	cancel()
	processtest.WaitFor(t, "the model call cancelled", func() bool { return gate.Parked() == 0 })
	processtest.WaitFor(t, "the lease released", func() bool { return !leased(t, db, session.ID) })
	read := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(ctx.ID)+"/"+session.ID), http.StatusOK)
	if len(read.Turns) != 0 {
		t.Errorf("turns = %d, want none for the cancelled call", len(read.Turns))
	}
}

func TestChat_ShutdownEndsAStreamWithAnErrorAndExitsCleanly(t *testing.T) {
	gate := new(aitest.Gate)
	held := textReply(t, "never")
	held.Hold, held.HoldAfter = gate, 1
	db := integration.Database(t)
	s := integration.Start(t, agentOptions(db, agentEndpoint(t, held)))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "shutdown"))
	session := createSession(t, c, ctx.ID)

	st := openStream(t, t.Context(), s, messagesOf(ctx.ID, session.ID), "hello")
	if e := st.next(t); e.Type != chat.EventMessageStarted {
		t.Fatalf("first event = %s, want message_started", e.Type)
	}
	gate.Await(t, 1)
	type result struct {
		events []sse.Event
		err    error
	}
	read := make(chan result, 1)
	go func() {
		events, err := st.rest()
		read <- result{events, err}
	}()
	if code := s.Stop(t); code != 0 {
		t.Fatalf("exit = %d, want 0:\n%s", code, s.Output())
	}
	r := <-read
	if r.err != nil || len(r.events) != 1 || r.events[0].Type != chat.EventError {
		t.Fatalf("events after the signal = %v, %v, want one error event", eventNames(r.events), r.err)
	}
	if f := decodeData[chat.Failure](t, r.events[0]); f.Reason != chat.ReasonShutdown || f.Message == "" {
		t.Errorf("error = %+v, want reason shutdown", f)
	}
	if n := turnCount(t, db, session.ID); n != 0 || leased(t, db, session.ID) {
		t.Errorf("after the shutdown: %d turns, leased %v, want none and released", n, leased(t, db, session.ID))
	}
}
