//go:build integration

package integration_test

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/postgres/pgtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

func TestSessionEvents_ACreateARenameAndADeletionEachEmitOneAndARefusalNone(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	kinds := []string{chat.ChatSessionCreated.Type(), chat.ChatSessionRenamed.Type(), chat.ChatSessionDeleted.Type()}
	published := integration.Subscribe(t, kinds...)
	at := createContext(t, c, explicit(contexts.Root, "told")).ID
	session := createSession(t, c, at)
	path := sessionsOf(at) + "/" + session.ID
	for range 2 {
		got := webtest.Decode[chat.Session](t, c.Put(t, path, chat.RenameSession{Name: "Harbor"}), http.StatusOK)
		if nameOf(got) != "Harbor" {
			t.Errorf("name = %q, want Harbor from a rename to the name it has too", nameOf(got))
		}
	}
	_ = c.Put(t, path, chat.RenameSession{Name: " "}).Problem(t, http.StatusBadRequest)
	exec(t, db.Pool, holding("1 hour"), session.ID)
	_ = c.Delete(t, path).Problem(t, http.StatusConflict)
	exec(t, db.Pool, "UPDATE chat_session SET lease_holder = NULL, lease_expires_at = NULL WHERE id = $1", session.ID)
	c.Delete(t, path).Expect(t, http.StatusNoContent)
	_ = c.Delete(t, path).Problem(t, http.StatusNotFound)
	_ = c.Put(t, path, chat.RenameSession{Name: "Gone"}).Problem(t, http.StatusNotFound)
	last := createSession(t, c, at)

	var got []string
	processtest.WaitFor(t, "the last session's created event", func() bool {
		got = nil
		for _, e := range published.Received() {
			if e.Subject == at {
				got = append(got, strings.TrimPrefix(e.Type, "mikoshi.chat.session.")+" "+string(e.Data))
			}
		}
		return len(got) > 0 && strings.Contains(got[len(got)-1], last.ID)
	})
	ids := `{"id":"` + session.ID + `","context_id":"` + at + `"`
	want := []string{
		"created " + ids + `,"name":null}`, "renamed " + ids + `,"name":"Harbor"}`, "deleted " + ids + "}",
		`created {"id":"` + last.ID + `","context_id":"` + at + `","name":null}`,
	}
	if !slices.Equal(got, want) {
		t.Errorf("events =\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

type listReader struct {
	mu    sync.Mutex
	waits map[string]bool
	err   error
}

func readAgain(t *testing.T, s *integration.Service, types ...string) *listReader {
	t.Helper()
	stream := openRelayQuery(t, s, processtest.Failsafe, url.Values{"type": types, "start": {"end"}}, "")
	r := &listReader{}
	r.read(stream.ctx, s)
	go func() {
		for {
			if _, err := stream.dec.Next(); err != nil {
				return
			}
			r.read(stream.ctx, s)
		}
	}()
	return r
}

func (r *listReader) read(ctx context.Context, s *integration.Service) {
	waits := map[string]bool{}
	err := func() error {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.URL()+allSessions, nil)
		if err != nil {
			return err
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			return err
		}
		defer func() { _ = res.Body.Close() }()
		if res.StatusCode != http.StatusOK {
			return fmt.Errorf("GET %s = %d", allSessions, res.StatusCode)
		}
		var page web.Page[chat.ListedSession]
		if err := json.NewDecoder(res.Body).Decode(&page); err != nil {
			return err
		}
		for _, l := range page.Items {
			waits[l.ID] = l.NeedsDecision
		}
		return nil
	}()
	r.mu.Lock()
	defer r.mu.Unlock()
	r.waits, r.err = waits, err
}

func (r *listReader) agrees(t *testing.T, s *integration.Service, what string, want map[string]bool) {
	t.Helper()
	processtest.WaitFor(t, "the reader's list after "+what, func() bool {
		r.mu.Lock()
		defer r.mu.Unlock()
		return r.err == nil && maps.Equal(r.waits, want)
	})
	served := map[string]bool{}
	for _, l := range listAll(t, s.Client(), "").Items {
		served[l.ID] = l.NeedsDecision
	}
	if !maps.Equal(served, want) {
		t.Errorf("after %s the service lists %v, want %v", what, served, want)
	}
}

type waitFixture struct {
	db             *pgtest.Database
	s              *integration.Service
	source, target string
	session        string
	list           *listReader
}

func (f waitFixture) say(t *testing.T, in chat.SendMessage) []sse.Event {
	t.Helper()
	events, err := openMessage(t, t.Context(), f.s, messagesOf(f.source, f.session), in).rest()
	if err != nil {
		t.Fatal(err)
	}
	return events
}

func startWaiting(t *testing.T, ask string, first modelCall, child map[string][]aitest.Reply) waitFixture {
	t.Helper()
	f := waitFixture{db: integration.Database(t)}
	endpoint := subagentEndpoint(t, []mainTurn{{"begin", toolReply(t, first)}}, child)
	f.s = integration.Start(t, boundOptions(t, f.db, endpoint))
	c := f.s.Client()
	f.source = createContext(t, c, explicit(contexts.Root, "desk")).ID
	f.target = createContext(t, c, explicit(contexts.Root, "harbor-files")).ID
	addRule(t, c, f.source, `{"tool":"start_subagent","argument":"target","values":["`+f.target+`"],"effect":"allow"}`)
	addRule(t, c, map[string]string{"source": f.source, "target": f.target}[ask], `{"tool":"list","effect":"ask"}`)
	f.session = createSession(t, c, f.source).ID
	f.list = readAgain(t, f.s, chat.ChatInteractionRequired.Type(), chat.ChatInteractionDecided.Type(),
		chat.ChatSessionDeleted.Type(), contexts.ContextDeleted.Type())
	f.list.agrees(t, f.s, "the first read", map[string]bool{f.session: false})
	f.say(t, chat.SendMessage{Text: "begin"})
	f.list.agrees(t, f.s, "the answer's stop", map[string]bool{f.session: true})
	return f
}

func TestSessionEvents_AReaderThatReadsAgainAfterEachAgreesOnWhatWaits(t *testing.T) {
	own := func(t *testing.T) waitFixture {
		return startWaiting(t, "source", modelCall{"call-1", "list", `{}`}, nil)
	}
	subagents := func(t *testing.T) waitFixture {
		return startWaiting(t, "target", modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")},
			map[string][]aitest.Reply{harborTask: {toolReply(t, modelCall{"sub-1", "list", `{}`}), textReply(t, boundFindings)}})
	}
	decided := func(call string) func(*testing.T, waitFixture) map[string]bool {
		return func(t *testing.T, f waitFixture) map[string]bool {
			decide(t, f.s, decisionsOf(f.source, f.session), chat.Decision{CallID: call, Decision: chat.DecisionApprove})
			return map[string]bool{f.session: false}
		}
	}
	interrupted := func(t *testing.T, f waitFixture) map[string]bool {
		f.say(t, chat.SendMessage{Text: "never mind", Interrupt: true})
		return map[string]bool{f.session: false}
	}
	deleted := func(t *testing.T, f waitFixture) map[string]bool {
		f.s.Client().Delete(t, sessionsOf(f.source)+"/"+f.session).Expect(t, http.StatusNoContent)
		return map[string]bool{}
	}
	sourceDeleted := func(t *testing.T, f waitFixture) map[string]bool {
		f.s.Client().Delete(t, "/api/contexts/"+f.source).Expect(t, http.StatusNoContent)
		return map[string]bool{}
	}
	targetDeleted := func(t *testing.T, f waitFixture) map[string]bool {
		f.s.Client().Delete(t, "/api/contexts/"+f.target).Expect(t, http.StatusNoContent)
		return map[string]bool{f.session: false}
	}
	for _, tc := range []struct {
		name  string
		start func(*testing.T) waitFixture
		end   func(*testing.T, waitFixture) map[string]bool
	}{
		{"its own call, decided", own, decided("call-1")},
		{"its own call, denied by an interrupting message", own, interrupted},
		{"its own call, the chat deleted", own, deleted},
		{"its own call, its context deleted", own, sourceDeleted},
		{"a sub-agent's call, decided", subagents, decided("call-1/sub-1")},
		{"a sub-agent's call, denied by an interrupting message", subagents, interrupted},
		{"a sub-agent's call, the chat deleted", subagents, deleted},
		{"a sub-agent's call, the sub-agent's own context deleted", subagents, targetDeleted},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := tc.start(t)
			f.s.Client().Post(t, messagesOf(f.source, f.session), chat.SendMessage{Text: "and then?"}).Expect(t, http.StatusAccepted)
			f.list.agrees(t, f.s, "a plain message", map[string]bool{f.session: true})
			f.list.agrees(t, f.s, "the wait's end", tc.end(t, f))
		})
	}
}

func TestSessionEvents_ASubAgentsWaitNamesTheChatAndNoArguments(t *testing.T) {
	published := integration.Subscribe(t, chat.ChatInteractionRequired.Type())
	f := startWaiting(t, "target", modelCall{"call-1", "start_subagent", boundArguments("/harbor-files")},
		map[string][]aitest.Reply{harborTask: {toolReply(t, modelCall{"sub-1", "list", `{}`}), textReply(t, boundFindings)}})
	pending := readSession(t, f.s.Client(), f.source, f.session).Pending
	if len(pending) != 1 {
		t.Fatalf("pending = %+v, want the sub-agent's call", pending)
	}
	e := published.AwaitType(t, chat.ChatInteractionRequired.Type(), f.session)
	want := `{"session_id":"` + f.session + `","calls":[{"interaction_id":"` + pending[0].ID + `","tool":"list"}]}`
	if string(e.Data) != want {
		t.Errorf("data = %s, want %s", e.Data, want)
	}
	if n := len(slices.DeleteFunc(published.Received(), func(e event.Event) bool { return e.Subject != f.session })); n != 1 {
		t.Errorf("events about the chat = %d, want 1", n)
	}
}
