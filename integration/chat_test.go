//go:build integration

package integration_test

import (
	"errors"
	"log/slog"
	"net/http"
	"reflect"
	"slices"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/postgres/pgtest"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/integration"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

func chatService(t *testing.T) (*chat.Service, *pgtest.Database, *webtest.Client) {
	t.Helper()
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	d := data.New(db.Session(), query.MustCatalog(query.Patterns()))
	events := integration.Recorder(t)
	tree := contexts.New(d, items.FilterFields(d), events)
	its := items.New(d, integration.Objects(t, integration.BucketName(t)), tree, events, "")
	s := chat.New(d, tree, its, search.New(d, its, nil, slog.New(slog.DiscardHandler), searchPolicy), events, integration.Broker(t), chatPolicy)
	if err := d.Verify(t.Context()); err != nil {
		t.Fatalf("verify the statements: %v", err)
	}
	return s, db, c
}

func sessionsOf(contextID string) string { return "/api/contexts/" + contextID + "/sessions" }

func createSession(t *testing.T, c *webtest.Client, contextID string) chat.Session {
	t.Helper()
	res := c.Post(t, sessionsOf(contextID), nil)
	created := webtest.Decode[chat.Session](t, res, http.StatusCreated)
	if loc := res.Header.Get("Location"); loc != sessionsOf(contextID)+"/"+created.ID {
		t.Errorf("Location = %q, want %s/%s", loc, sessionsOf(contextID), created.ID)
	}
	return created
}

func userText(text string) protocol.Item {
	return protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{protocol.InputText{Text: text}}}
}

func TestChat_SessionRoutes(t *testing.T) {
	c := integration.Start(t, integration.Options{}).Client()
	ctx := createContext(t, c, explicit(contexts.Root, "chat"))

	before := time.Now().UTC().Add(-time.Minute)
	created := createSession(t, c, ctx.ID)
	if id, err := uuid.Parse(created.ID); err != nil || id[6]>>4 != 7 {
		t.Errorf("id %q, want a version-7 UUID", created.ID)
	}
	if created.ContextID != ctx.ID || created.Saved || created.CreatedAt.Location() != time.UTC || created.CreatedAt.Before(before) {
		t.Errorf("created %+v, want an unsaved session of %s created now, in UTC", created, ctx.ID)
	}

	read := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(ctx.ID)+"/"+created.ID), http.StatusOK)
	if read.ID != created.ID || read.Turns == nil || len(read.Turns) != 0 {
		t.Errorf("read %+v, want the session with an empty turns list", read)
	}

	c.Put(t, sessionsOf(ctx.ID)+"/"+created.ID+"/saved", nil).Expect(t, http.StatusNoContent)
	c.Put(t, sessionsOf(ctx.ID)+"/"+created.ID+"/saved", nil).Expect(t, http.StatusNoContent)
	if got := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(ctx.ID)+"/"+created.ID), http.StatusOK); !got.Saved {
		t.Error("session not saved after the save")
	}
	c.Delete(t, sessionsOf(ctx.ID)+"/"+created.ID+"/saved").Expect(t, http.StatusNoContent)
	c.Delete(t, sessionsOf(ctx.ID)+"/"+created.ID+"/saved").Expect(t, http.StatusNoContent)
	if got := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(ctx.ID)+"/"+created.ID), http.StatusOK); got.Saved {
		t.Error("session saved after the unsave")
	}
}

func TestChat_SessionsPagedNewestFirst(t *testing.T) {
	c := integration.Start(t, integration.Options{}).Client()
	ctx := createContext(t, c, explicit(contexts.Root, "paged"))
	other := createContext(t, c, explicit(contexts.Root, "other"))
	createSession(t, c, other.ID)

	var ids []string
	for range 3 {
		ids = append(ids, createSession(t, c, ctx.ID).ID)
	}
	slices.Reverse(ids)

	first := webtest.Decode[web.Page[chat.Session]](t, c.Get(t, sessionsOf(ctx.ID)+"?size=2"), http.StatusOK)
	if first.Total == nil || *first.Total != 3 || !first.More || len(first.Items) != 2 {
		t.Fatalf("first page = %+v, want 2 of 3", first)
	}
	second := webtest.Decode[web.Page[chat.Session]](t, c.Get(t, sessionsOf(ctx.ID)+"?size=2&page=2"), http.StatusOK)
	var got []string
	for _, s := range append(first.Items, second.Items...) {
		got = append(got, s.ID)
	}
	if !slices.Equal(got, ids) {
		t.Errorf("sessions = %v, want %v, newest first and none of the other context's", got, ids)
	}
	if first.Next == "" {
		t.Fatal("first page carries no cursor")
	}
	next := webtest.Decode[web.Page[chat.Session]](t, c.Get(t, sessionsOf(ctx.ID)+"?size=2&cursor="+first.Next), http.StatusOK)
	if len(next.Items) != 1 || next.Items[0].ID != ids[2] {
		t.Errorf("continued page = %+v, want the oldest session", next.Items)
	}
}

func TestChat_SessionRefusals(t *testing.T) {
	c := integration.Start(t, integration.Options{}).Client()
	ctx := createContext(t, c, explicit(contexts.Root, "refusals"))
	other := createContext(t, c, explicit(contexts.Root, "elsewhere"))
	s := createSession(t, c, ctx.ID)
	unknown := uuid.NewV7().String()

	if p := c.Post(t, sessionsOf(unknown), nil).Problem(t, http.StatusNotFound); p.Detail != chat.ErrContextNotFound.Error() {
		t.Errorf("create under an unknown context: detail %q", p.Detail)
	}
	if p := c.Get(t, sessionsOf(unknown)).Problem(t, http.StatusNotFound); p.Detail != chat.ErrContextNotFound.Error() {
		t.Errorf("list of an unknown context: detail %q", p.Detail)
	}
	for _, path := range []string{
		sessionsOf(ctx.ID) + "/" + unknown,
		sessionsOf(other.ID) + "/" + s.ID,
	} {
		if p := c.Get(t, path).Problem(t, http.StatusNotFound); p.Detail != chat.ErrSessionNotFound.Error() {
			t.Errorf("read of %s: detail %q", path, p.Detail)
		}
		if p := c.Put(t, path+"/saved", nil).Problem(t, http.StatusNotFound); p.Detail != chat.ErrSessionNotFound.Error() {
			t.Errorf("save of %s: detail %q", path, p.Detail)
		}
	}
	for _, path := range []string{"/api/contexts/x/sessions", sessionsOf(ctx.ID) + "/x", sessionsOf(ctx.ID) + "?sort=id"} {
		c.Get(t, path).Expect(t, http.StatusBadRequest)
	}
	c.Post(t, "/api/contexts/x/sessions", nil).Expect(t, http.StatusBadRequest)
	c.Delete(t, sessionsOf(ctx.ID)+"/x/saved").Expect(t, http.StatusBadRequest)
}

func TestChat_AppendStoresTurnsInOrderAndTheReadReturnsThem(t *testing.T) {
	s, _, c := chatService(t)
	ctx := createContext(t, c, explicit(contexts.Root, "turns"))
	session := createSession(t, c, ctx.ID)

	first := agent.Turn{
		Input:       []protocol.Item{userText("what does it say?")},
		Output:      []protocol.Item{protocol.FunctionCall{ID: "fc_1", Status: protocol.StatusCompleted, CallID: "c1", Name: "search", Arguments: `{"query":"it"}`}},
		ToolOutputs: []protocol.FunctionCallOutput{{CallID: "c1", Output: `{"hits":[]}`}},
	}
	second := agent.Turn{
		Output: []protocol.Item{
			protocol.Reasoning{ID: "rs_1", EncryptedContent: "opaque"},
			protocol.Message{ID: "msg_1", Status: protocol.StatusCompleted, Role: protocol.RoleAssistant, Content: []protocol.ContentPart{protocol.OutputText{Text: "Nothing."}}},
		},
	}
	if err := s.Append(t.Context(), session.ID, first); err != nil {
		t.Fatalf("Append first: %v", err)
	}
	if err := s.Append(t.Context(), session.ID, second); err != nil {
		t.Fatalf("Append second: %v", err)
	}

	got, err := s.Items(t.Context(), session.ID)
	if err != nil {
		t.Fatalf("Items: %v", err)
	}
	if want := append(first.Items(), second.Items()...); !reflect.DeepEqual(got, want) {
		t.Errorf("items = %#v, want %#v", got, want)
	}

	read := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(ctx.ID)+"/"+session.ID), http.StatusOK)
	if len(read.Turns) != 2 || read.Turns[0].Seq != 1 || read.Turns[1].Seq != 2 {
		t.Fatalf("turns = %+v, want 1 and 2", read.Turns)
	}
	if !reflect.DeepEqual([]protocol.Item(read.Turns[1].Items), second.Items()) {
		t.Errorf("second turn = %#v, want %#v", read.Turns[1].Items, second.Items())
	}
	if !read.ActiveAt.After(session.ActiveAt) {
		t.Errorf("active_at = %v, want it moved past %v by the append", read.ActiveAt, session.ActiveAt)
	}
}

func TestChat_AppendToAnUnknownSessionWritesNothing(t *testing.T) {
	s, db, _ := chatService(t)
	unknown := uuid.NewV7().String()
	if err := s.Append(t.Context(), unknown, agent.Turn{Input: []protocol.Item{userText("hi")}}); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Append = %v, want ErrSessionNotFound", err)
	}
	if _, err := s.Items(t.Context(), unknown); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Items = %v, want ErrSessionNotFound", err)
	}
	if n := countRows(t, db, "SELECT count(*) FROM chat_turn"); n != 0 {
		t.Errorf("turns = %d, want none", n)
	}
}

func TestChat_ConcurrentAppendsNumberTheirTurnsInTurn(t *testing.T) {
	s, db, c := chatService(t)
	ctx := createContext(t, c, explicit(contexts.Root, "concurrent"))
	session := createSession(t, c, ctx.ID)

	const n = 8
	errs := make(chan error, n)
	for i := range n {
		go func() {
			errs <- s.Append(t.Context(), session.ID, agent.Turn{Input: []protocol.Item{userText(string(rune('a' + i)))}})
		}()
	}
	for range n {
		if err := <-errs; err != nil {
			t.Errorf("Append: %v", err)
		}
	}
	if got := countRows(t, db, "SELECT count(DISTINCT seq) FROM chat_turn WHERE session_id = $1 AND seq BETWEEN 1 AND $2", session.ID, n); got != n {
		t.Errorf("distinct turns 1..%d = %d, want %d", n, got, n)
	}
}

func TestChat_SessionsDeletedWithTheirContext(t *testing.T) {
	s, db, c := chatService(t)
	parent := createContext(t, c, explicit(contexts.Root, "parent"))
	child := createContext(t, c, explicit(parent.ID, "child"))
	kept := createContext(t, c, explicit(contexts.Root, "kept"))
	gone := createSession(t, c, child.ID)
	keep := createSession(t, c, kept.ID)
	for _, id := range []string{gone.ID, keep.ID} {
		if err := s.Append(t.Context(), id, agent.Turn{Input: []protocol.Item{userText("hi")}}); err != nil {
			t.Fatal(err)
		}
		queueMessage(t, db, id, "waiting")
	}

	c.Delete(t, "/api/contexts/"+parent.ID+"?confirm=1").Expect(t, http.StatusNoContent)

	if n := countRows(t, db, "SELECT count(*) FROM chat_session WHERE id = $1", gone.ID); n != 0 {
		t.Errorf("sessions of the deleted subtree = %d, want none", n)
	}
	if n := countRows(t, db, "SELECT count(*) FROM chat_turn WHERE session_id = $1", gone.ID); n != 0 {
		t.Errorf("turns of the deleted subtree's session = %d, want none", n)
	}
	if n := queuedCount(t, db, gone.ID); n != 0 {
		t.Errorf("queued messages of the deleted subtree's session = %d, want none", n)
	}
	if n := queuedCount(t, db, keep.ID); n != 1 {
		t.Errorf("queued messages of the kept session = %d, want its one", n)
	}
	if items, err := s.Items(t.Context(), keep.ID); err != nil || len(items) != 1 {
		t.Errorf("Items of the kept session = %v, %v, want its one item", items, err)
	}
}

func TestChat_ReclaimerDeletesIdleSessionsButSavedAndLeasedOnes(t *testing.T) {
	s, db, c := chatService(t)
	ctx := createContext(t, c, explicit(contexts.Root, "expiry"))
	session := func(age time.Duration, saved bool, lease time.Duration, holder bool) string {
		t.Helper()
		id := createSession(t, c, ctx.ID).ID
		if err := s.Append(t.Context(), id, agent.Turn{Input: []protocol.Item{userText("hi")}}); err != nil {
			t.Fatal(err)
		}
		queueMessage(t, db, id, "waiting")
		var leaseHolder any
		var leaseExpires any
		if holder {
			leaseHolder = "replica-1"
			leaseExpires = time.Now().Add(lease)
		}
		_, err := db.Pool.ExecContext(t.Context(),
			"UPDATE chat_session SET active_at = now() - make_interval(secs => $2), saved = $3, lease_holder = $4, lease_expires_at = $5 WHERE id = $1",
			id, age.Seconds(), saved, leaseHolder, leaseExpires)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	const age = 30 * 24 * time.Hour
	idle := session(age+2*time.Hour, false, 0, false)
	idler := session(age+3*time.Hour, false, 0, false)
	expiredLease := session(age+time.Hour, false, -time.Minute, true)
	fresh := session(age-time.Hour, false, 0, false)
	saved := session(age+time.Hour, true, 0, false)
	leased := session(age+time.Hour, false, time.Hour, true)

	more, err := s.Reclaimer(age).Pass(t.Context(), 2)
	if err != nil || !more {
		t.Fatalf("first Pass = %t, %v, want true at the budget", more, err)
	}
	if exists(t, db, idler) || exists(t, db, idle) || !exists(t, db, expiredLease) {
		t.Errorf("after the first pass: want the two longest idle deleted and the next kept")
	}
	more, err = s.Reclaimer(age).Pass(t.Context(), 2)
	if err != nil || more {
		t.Fatalf("second Pass = %t, %v, want false under the budget", more, err)
	}
	if exists(t, db, expiredLease) {
		t.Error("the session under an expired lease was kept")
	}
	for name, id := range map[string]string{"fresh": fresh, "saved": saved, "leased": leased} {
		if !exists(t, db, id) {
			t.Errorf("the %s session was deleted", name)
		}
	}
	for _, id := range []string{idle, idler, expiredLease} {
		if n := countRows(t, db, "SELECT count(*) FROM chat_turn WHERE session_id = $1", id); n != 0 {
			t.Errorf("turns of reclaimed session %s = %d, want none", id, n)
		}
		if n := queuedCount(t, db, id); n != 0 {
			t.Errorf("queued messages of reclaimed session %s = %d, want none", id, n)
		}
	}
	if n := queuedCount(t, db, saved); n != 1 {
		t.Errorf("queued messages of the kept saved session = %d, want its one", n)
	}
}

func TestChat_UnsaveMovesActivityToNowAndSaveKeepsIt(t *testing.T) {
	s, db, c := chatService(t)
	ctx := createContext(t, c, explicit(contexts.Root, "unsave"))
	const age = 30 * 24 * time.Hour
	id := createSession(t, c, ctx.ID).ID
	path := sessionsOf(ctx.ID) + "/" + id
	exec(t, db.Pool, "UPDATE chat_session SET active_at = now() - make_interval(secs => $2) WHERE id = $1", id, (age + time.Hour).Seconds())

	c.Put(t, path+"/saved", nil).Expect(t, http.StatusNoContent)
	saved := webtest.Decode[chat.Transcript](t, c.Get(t, path), http.StatusOK)
	if time.Since(saved.ActiveAt) < age {
		t.Errorf("active_at after the save = %v, want it left past the reclaimer's age", saved.ActiveAt)
	}

	before := time.Now().UTC().Add(-time.Minute)
	c.Delete(t, path+"/saved").Expect(t, http.StatusNoContent)
	unsaved := webtest.Decode[chat.Transcript](t, c.Get(t, path), http.StatusOK)
	if unsaved.Saved || unsaved.ActiveAt.Before(before) {
		t.Errorf("after the unsave: saved %t, active_at %v; want unsaved and active from now", unsaved.Saved, unsaved.ActiveAt)
	}
	if _, err := s.Reclaimer(age).Pass(t.Context(), 10); err != nil {
		t.Fatal(err)
	}
	if !exists(t, db, id) {
		t.Error("the session unsaved now was reclaimed")
	}
}

func queueMessage(t *testing.T, db *pgtest.Database, sessionID, text string) {
	t.Helper()
	exec(t, db.Pool, "INSERT INTO chat_queued_message (id, session_id, text) VALUES ($1, $2, $3)", uuid.NewV7().String(), sessionID, text)
}

func queuedCount(t *testing.T, db *pgtest.Database, sessionID string) int {
	t.Helper()
	return countRows(t, db, "SELECT count(*) FROM chat_queued_message WHERE session_id = $1", sessionID)
}

func exists(t *testing.T, db *pgtest.Database, id string) bool {
	t.Helper()
	return countRows(t, db, "SELECT count(*) FROM chat_session WHERE id = $1", id) == 1
}
