//go:build integration

package integration_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk/webtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

type sentMessage struct {
	Role    string          `json:"role"`
	Content json.RawMessage `json:"content"`
}

func modelMessages(t *testing.T, endpoint *aitest.Endpoint, call int) []sentMessage {
	t.Helper()
	reqs := modelCalls(endpoint)
	if len(reqs) < call {
		t.Fatalf("model calls = %d, want at least %d", len(reqs), call)
	}
	var body struct {
		Messages []sentMessage `json:"messages"`
	}
	if err := json.Unmarshal(reqs[call-1].Body, &body); err != nil {
		t.Fatalf("decode model call %d: %v", call, err)
	}
	return body.Messages
}

func messageRoles(messages []sentMessage) []string {
	var out []string
	for _, m := range messages {
		out = append(out, m.Role)
	}
	return out
}

func queueMessageTo(t *testing.T, c *webtest.Client, path, text string) chat.QueuedMessage {
	t.Helper()
	return queueTo(t, c, path, chat.SendMessage{Text: text})
}

func queueTo(t *testing.T, c *webtest.Client, path string, message chat.SendMessage) chat.QueuedMessage {
	t.Helper()
	q := webtest.Decode[chat.QueuedMessage](t, c.Post(t, path, message), http.StatusAccepted)
	if q.ID == "" || q.Text != message.Text || q.Interrupt != message.Interrupt || q.QueuedAt.IsZero() {
		t.Fatalf("202 body = %+v, want the queued message %+v with its id", q, message)
	}
	return q
}

func startedIDs(t *testing.T, events []sse.Event) []string {
	t.Helper()
	var out []string
	for _, e := range events {
		if e.Type == chat.EventMessageStarted {
			out = append(out, decodeData[chat.MessageStarted](t, e).ID)
		}
	}
	return out
}

func TestChat_APlainMessageSentMidAnswerIsTakenOnceTheAnswerSettles(t *testing.T) {
	gate := new(aitest.Gate)
	held := toolReply(t, modelCall{"call-1", "nope", `{}`})
	held.Hold, held.HoldAfter = gate, 1
	db := integration.Database(t)
	endpoint := agentEndpoint(t, held, textReply(t, "first answered"), textReply(t, "second answered"))
	s := integration.Start(t, agentOptions(db, endpoint))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "mid-answer"))
	session := createSession(t, c, ctx.ID)
	path := messagesOf(ctx.ID, session.ID)

	st := openStream(t, t.Context(), s, path, "first")
	if e := st.next(t); e.Type != chat.EventMessageStarted {
		t.Fatalf("first event = %s, want message_started", e.Type)
	}
	gate.Await(t, 1)
	q := queueMessageTo(t, c, path, "second")
	read := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(ctx.ID)+"/"+session.ID), http.StatusOK)
	if len(read.Queued) != 1 || read.Queued[0].ID != q.ID {
		t.Errorf("session read's queue = %+v, want the queued message", read.Queued)
	}
	gate.Open()
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	want := []string{
		chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := eventNames(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := decodeData[chat.MessageStarted](t, events[5]); got.ID != q.ID || got.Text != "second" {
		t.Errorf("message_started = %+v, want the queued message %s", got, q.ID)
	}
	if got, want := messageRoles(modelMessages(t, endpoint, 2)), []string{"system", "user", "assistant", "tool"}; !reflect.DeepEqual(got, want) {
		t.Errorf("second model call's roles = %v, want %v: the plain message not taken ahead of it", got, want)
	}
	third := modelMessages(t, endpoint, 3)
	if got, want := messageRoles(third), []string{"system", "user", "assistant", "tool", "assistant", "user"}; !reflect.DeepEqual(got, want) {
		t.Errorf("third model call's roles = %v, want %v: the settled answer, then the queued message", got, want)
	} else if !strings.Contains(string(third[5].Content), "second") {
		t.Errorf("third model call's last message = %s, want the queued message", third[5].Content)
	}
	read = webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(ctx.ID)+"/"+session.ID), http.StatusOK)
	if len(read.Turns) != 3 || len(read.Turns[2].Items) != 2 || len(read.Queued) != 0 {
		t.Fatalf("transcript = %+v, want the third turn holding the queued message and its answer, and an empty queue", read)
	}
	if n := queuedCount(t, db, session.ID); n != 0 || leased(t, db, session.ID) {
		t.Errorf("after the answer: %d queued, leased %v, want none and released", n, leased(t, db, session.ID))
	}
}

func TestChat_AnInterruptingMessageIsTakenAtTheNextModelCallAndPlainOnesAtSettle(t *testing.T) {
	gate := new(aitest.Gate)
	held := toolReply(t, modelCall{"call-1", "nope", `{}`})
	held.Hold, held.HoldAfter = gate, 1
	db := integration.Database(t)
	endpoint := agentEndpoint(t, held, textReply(t, "changed course"), textReply(t, "plain answered"))
	s := integration.Start(t, agentOptions(db, endpoint))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "interrupt"))
	session := createSession(t, c, ctx.ID)
	path := messagesOf(ctx.ID, session.ID)

	st := openStream(t, t.Context(), s, path, "first")
	if e := st.next(t); e.Type != chat.EventMessageStarted {
		t.Fatalf("first event = %s, want message_started", e.Type)
	}
	gate.Await(t, 1)
	plain := queueMessageTo(t, c, path, "plain")
	urgent := queueTo(t, c, path, chat.SendMessage{Text: "urgent", Interrupt: true})
	gate.Open()
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	want := []string{
		chat.EventToolCall, chat.EventToolResult, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := eventNames(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := startedIDs(t, events); !reflect.DeepEqual(got, []string{urgent.ID, plain.ID}) {
		t.Errorf("message_started ids = %v, want the interrupting message %s at the next call, then the plain one %s at settle", got, urgent.ID, plain.ID)
	}
	second := modelMessages(t, endpoint, 2)
	if got, want := messageRoles(second), []string{"system", "user", "assistant", "tool", "user"}; !reflect.DeepEqual(got, want) {
		t.Errorf("second model call's roles = %v, want %v: the interrupting message after the tool output", got, want)
	} else if !strings.Contains(string(second[4].Content), "urgent") {
		t.Errorf("second model call's last message = %s, want the interrupting message", second[4].Content)
	}
	if n := queuedCount(t, db, session.ID); n != 0 || leased(t, db, session.ID) || turnCount(t, db, session.ID) != 3 {
		t.Errorf("after the answer: %d queued, leased %v, %d turns, want none, released, 3", n, leased(t, db, session.ID), turnCount(t, db, session.ID))
	}
}

func TestChat_AMessageSentAsTheAnswerEndsStartsTheNextTurnOnTheSameStream(t *testing.T) {
	gate := new(aitest.Gate)
	held := textReply(t, "first answered")
	held.Hold, held.HoldAfter = gate, 1
	db := integration.Database(t)
	endpoint := agentEndpoint(t, held, textReply(t, "second answered"))
	s := integration.Start(t, agentOptions(db, endpoint))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "next-turn"))
	session := createSession(t, c, ctx.ID)
	path := messagesOf(ctx.ID, session.ID)

	st := openStream(t, t.Context(), s, path, "first")
	if e := st.next(t); e.Type != chat.EventMessageStarted {
		t.Fatalf("first event = %s, want message_started", e.Type)
	}
	gate.Await(t, 1)
	q := queueMessageTo(t, c, path, "second")
	gate.Open()
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	want := []string{
		chat.EventTextDelta, chat.EventTurnCommitted,
		chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone,
	}
	if got := eventNames(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	if got := startedIDs(t, events); !reflect.DeepEqual(got, []string{q.ID}) {
		t.Errorf("message_started ids = %v, want the queued message once", got)
	}
	if got := len(modelCalls(endpoint)); got != 2 {
		t.Errorf("model calls = %d, want 2", got)
	}
	if got, want := messageRoles(modelMessages(t, endpoint, 2)), []string{"system", "user", "assistant", "user"}; !reflect.DeepEqual(got, want) {
		t.Errorf("the next turn's roles = %v, want %v", got, want)
	}
	if n := queuedCount(t, db, session.ID); n != 0 || leased(t, db, session.ID) || turnCount(t, db, session.ID) != 2 {
		t.Errorf("after the answer: %d queued, leased %v, %d turns, want none, released, 2", n, leased(t, db, session.ID), turnCount(t, db, session.ID))
	}
}

func TestChat_ADroppedStreamsMessageIsTakenAheadOfTheNextRequestsOwn(t *testing.T) {
	gate := new(aitest.Gate)
	held := textReply(t, "never")
	held.Hold, held.HoldAfter = gate, 1
	db := integration.Database(t)
	endpoint := agentEndpoint(t, held, textReply(t, "all answered"))
	s := integration.Start(t, agentOptions(db, endpoint))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "dropped"))
	session := createSession(t, c, ctx.ID)
	path := messagesOf(ctx.ID, session.ID)

	reqCtx, cancel := context.WithCancel(t.Context())
	st := openStream(t, reqCtx, s, path, "first")
	e := st.next(t)
	if e.Type != chat.EventMessageStarted {
		t.Fatalf("first event = %s, want message_started", e.Type)
	}
	dropped := decodeData[chat.MessageStarted](t, e)
	gate.Await(t, 1)
	q := queueMessageTo(t, c, path, "left behind")
	cancel()
	processtest.WaitFor(t, "the lease released", func() bool { return !leased(t, db, session.ID) })
	read := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(ctx.ID)+"/"+session.ID), http.StatusOK)
	if len(read.Turns) != 0 || len(read.Queued) != 2 || read.Queued[0].ID != dropped.ID || read.Queued[1].ID != q.ID {
		t.Fatalf("after the drop: %d turns, queue %+v, want none, and the dropped request's own message %s ahead of %s", len(read.Turns), read.Queued, dropped.ID, q.ID)
	}

	next := openStream(t, t.Context(), s, path, "own")
	events, err := next.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	want := []string{chat.EventMessageStarted, chat.EventMessageStarted, chat.EventMessageStarted, chat.EventTextDelta, chat.EventTurnCommitted, chat.EventDone}
	if got := eventNames(events); !reflect.DeepEqual(got, want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	first, queued, own := decodeData[chat.MessageStarted](t, events[0]), decodeData[chat.MessageStarted](t, events[1]), decodeData[chat.MessageStarted](t, events[2])
	if first != dropped || queued.ID != q.ID || queued.Text != "left behind" || own.Text != "own" {
		t.Errorf("message_started = %+v, %+v, %+v, want the dropped request's own message announced again, the queued one, then the request's own", first, queued, own)
	}
	read = webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(ctx.ID)+"/"+session.ID), http.StatusOK)
	if len(read.Turns) != 1 || len(read.Turns[0].Items) != 4 {
		t.Fatalf("turns = %+v, want one turn: the three messages and the answer", read.Turns)
	}
	raw, err := json.Marshal(read.Turns[0].Items[:3])
	if err != nil {
		t.Fatal(err)
	}
	i, j, k := bytes.Index(raw, []byte(`"first"`)), bytes.Index(raw, []byte("left behind")), bytes.Index(raw, []byte(`"own"`))
	if i < 0 || j < i || k < j {
		t.Errorf("turn input = %s, want the dropped request's own message, the queued one, then the request's own", raw)
	}
	if n := queuedCount(t, db, session.ID); n != 0 || leased(t, db, session.ID) {
		t.Errorf("after the answer: %d queued, leased %v, want none and released", n, leased(t, db, session.ID))
	}
}

func TestChat_ConcurrentMessagesToOneSessionAreEachDeliveredOnce(t *testing.T) {
	db := integration.Database(t)
	s := integration.Start(t, agentOptions(db, agentEndpoint(t, textReply(t, "ok"))))
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "concurrent"))
	session := createSession(t, c, ctx.ID)
	url := s.URL() + messagesOf(ctx.ID, session.ID)

	const n = 8
	type outcome struct {
		status    int
		queuedID  string
		delivered []string
		last      string
		err       error
	}
	var (
		wg       sync.WaitGroup
		start    = make(chan struct{})
		outcomes = make([]outcome, n)
	)
	for i := range n {
		wg.Go(func() {
			<-start
			o := &outcomes[i]
			body, _ := json.Marshal(chat.SendMessage{Text: "message " + string(rune('a'+i))})
			res, err := http.Post(url, "application/json", bytes.NewReader(body))
			if err != nil {
				o.err = err
				return
			}
			defer func() { _ = res.Body.Close() }()
			o.status = res.StatusCode
			if res.StatusCode == http.StatusAccepted {
				var q chat.QueuedMessage
				o.err = json.NewDecoder(res.Body).Decode(&q)
				o.queuedID = q.ID
				return
			}
			dec := sse.NewDecoder(res.Body)
			for {
				e, err := dec.Next()
				if err == io.EOF {
					return
				}
				if err != nil {
					o.err = err
					return
				}
				o.last = e.Type
				if e.Type == chat.EventMessageStarted {
					var m chat.MessageStarted
					if err := json.Unmarshal(e.Data, &m); err != nil {
						o.err = err
						return
					}
					o.delivered = append(o.delivered, m.ID)
				}
			}
		})
	}
	close(start)
	wg.Wait()

	delivered := map[string]int{}
	answers := 0
	var queued []string
	for i, o := range outcomes {
		switch {
		case o.err != nil:
			t.Errorf("request %d: %v", i, o.err)
		case o.status == http.StatusOK:
			answers++
			if o.last != chat.EventDone {
				t.Errorf("request %d's stream ended with %s, want done", i, o.last)
			}
			for _, id := range o.delivered {
				delivered[id]++
			}
		case o.status == http.StatusAccepted:
			queued = append(queued, o.queuedID)
		default:
			t.Errorf("request %d = %d, want 200 or 202", i, o.status)
		}
	}
	if answers == 0 {
		t.Fatal("no request answered with a stream")
	}
	for id, count := range delivered {
		if count != 1 {
			t.Errorf("message %s delivered %d times, want once", id, count)
		}
	}
	for _, id := range queued {
		if delivered[id] == 0 {
			t.Errorf("queued message %s was never delivered", id)
		}
	}
	if len(delivered) != n {
		t.Errorf("messages delivered = %d, want all %d: %d streams, %d queued", len(delivered), n, answers, len(queued))
	}
	if q := queuedCount(t, db, session.ID); q != 0 || leased(t, db, session.ID) {
		t.Errorf("after every answer: %d queued, leased %v, want none and released", q, leased(t, db, session.ID))
	}
}
