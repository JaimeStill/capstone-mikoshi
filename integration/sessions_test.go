//go:build integration

package integration_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/migrate"
	"github.com/standards-lab/sqlate/postgres/pgtest"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

const allSessions = "/api/sessions"

func listAll(t *testing.T, c *webtest.Client, query string) web.Page[chat.ListedSession] {
	t.Helper()
	return webtest.Decode[web.Page[chat.ListedSession]](t, c.Get(t, allSessions+query), http.StatusOK)
}

func listedIDs(page web.Page[chat.ListedSession]) []string {
	var out []string
	for _, s := range page.Items {
		out = append(out, s.ID)
	}
	return out
}

func activeAgo(t *testing.T, db *pgtest.Database, id string, ago time.Duration) {
	t.Helper()
	exec(t, db.Pool, "UPDATE chat_session SET active_at = now() - make_interval(secs => $2) WHERE id = $1", id, ago.Seconds())
}

func pendingCall(t *testing.T, db *pgtest.Database, session string) string {
	t.Helper()
	id := uuid.NewV7().String()
	exec(t, db.Pool, "INSERT INTO chat_turn (session_id, seq, items) VALUES ($1, 1, '[]')", session)
	exec(t, db.Pool, "INSERT INTO chat_interaction (id, session_id, turn_seq, position, call_id, tool, arguments) VALUES ($1, $2, 1, 0, 'c1', 'read', '{}')", id, session)
	return id
}

func insertChild(t *testing.T, db *pgtest.Database, parent, contextID, call string, status chat.ChildStatus) string {
	t.Helper()
	id := uuid.NewV7().String()
	exec(t, db.Pool, `INSERT INTO chat_session (id, context_id, parent_session_id, parent_turn_seq, parent_call_id, status, started_at)
		VALUES ($1, $2, $3, 1, $4, $5, now())`, id, contextID, parent, call, string(status))
	return id
}

func TestSessions_EveryContextsSessionsLatestActiveFirstWithTheirPaths(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	harbor := createContext(t, c, explicit(contexts.Root, "harbor"))
	files := createContext(t, c, explicit(harbor.ID, "files"))
	old := createSession(t, c, contexts.Root)
	deep := createSession(t, c, files.ID)
	recent := createSession(t, c, harbor.ID)
	activeAgo(t, db, old.ID, 3*time.Hour)
	activeAgo(t, db, deep.ID, time.Hour)
	activeAgo(t, db, recent.ID, 2*time.Hour)
	insertChild(t, db, old.ID, files.ID, "c1", chat.ChildRunning)
	c.Put(t, sessionsOf(harbor.ID)+"/"+recent.ID+"/saved", nil).Expect(t, http.StatusNoContent)

	page := listAll(t, c, "")
	if got, want := listedIDs(page), []string{deep.ID, recent.ID, old.ID}; !slices.Equal(got, want) {
		t.Fatalf("sessions = %v, want %v, the latest active first and no child", got, want)
	}
	if page.Total == nil || *page.Total != 3 || page.More {
		t.Errorf("page = %+v, want all 3", page)
	}
	root := chat.ContextStep{ID: contexts.Root, Name: "root"}
	wantPaths := [][]chat.ContextStep{
		{root, {ID: harbor.ID, Name: "harbor"}, {ID: files.ID, Name: "files"}},
		{root, {ID: harbor.ID, Name: "harbor"}},
		{root},
	}
	for i, want := range wantPaths {
		if got := page.Items[i]; !slices.Equal(got.Path, want) || got.ContextID != want[len(want)-1].ID {
			t.Errorf("session %d: context %s, path %v; want %v", i, got.ContextID, got.Path, want)
		}
	}
	if s := page.Items[1]; !s.Saved || s.ExpiresAt != nil {
		t.Errorf("the saved session = %+v, want it saved with no expiry", s)
	}
	if s := page.Items[0]; s.Saved || s.ExpiresAt == nil || !s.ExpiresAt.Equal(s.ActiveAt.Add(30*24*time.Hour)) {
		t.Errorf("the unsaved session = %+v, want its expiry the configured 720h past its last activity", s)
	}

	raw := webtest.Decode[struct {
		Items []map[string]json.RawMessage `json:"items"`
	}](t, c.Get(t, allSessions), http.StatusOK)
	if got := string(raw.Items[1]["expires_at"]); got != "null" {
		t.Errorf("expires_at of a saved session = %s, want null", got)
	}

	c.Put(t, "/api/contexts/"+harbor.ID, []byte(`{"name":"port"}`)).Expect(t, http.StatusOK)
	if got := listAll(t, c, "?size=1").Items[0].Path; len(got) != 3 || got[1].Name != "port" {
		t.Errorf("path after a rename = %v, want the new name", got)
	}
}

func TestSessions_SayWhichWaitsOnAPersonsDecision(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	at := createContext(t, c, explicit(contexts.Root, "asks")).ID
	want := map[string]bool{}
	session := func(waits bool) string {
		id := createSession(t, c, at).ID
		want[id] = waits
		return id
	}
	session(false)
	pendingCall(t, db, session(true))
	decided := pendingCall(t, db, session(false))
	exec(t, db.Pool, "UPDATE chat_interaction SET decision = 'deny', decision_id = $1, decided_at = now() WHERE id = $1", decided)
	pendingCall(t, db, insertChild(t, db, session(true), at, "c1", chat.ChildPaused))
	pendingCall(t, db, insertChild(t, db, session(false), at, "c1", chat.ChildStopped))

	for _, s := range listAll(t, c, "").Items {
		if s.NeedsDecision != want[s.ID] {
			t.Errorf("needs_decision of %s = %t, want %t", s.ID, s.NeedsDecision, want[s.ID])
		}
		read := webtest.Decode[chat.Transcript](t, c.Get(t, sessionsOf(at)+"/"+s.ID), http.StatusOK)
		if (len(read.Pending) > 0) != s.NeedsDecision {
			t.Errorf("session %s: pending %v beside needs_decision %t, want them to agree", s.ID, read.Pending, s.NeedsDecision)
		}
	}
}

func TestSessions_PageByCursorPastTiesAndWhatBecomesActiveMeanwhile(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	at := createContext(t, c, explicit(contexts.Root, "pages")).ID
	var ids []string
	for range 7 {
		ids = append(ids, createSession(t, c, at).ID)
	}
	exec(t, db.Pool, "UPDATE chat_session SET active_at = now() - interval '1 hour'")
	slices.Reverse(ids)

	page := listAll(t, c, "?size=3")
	got := listedIDs(page)
	exec(t, db.Pool, "UPDATE chat_session SET active_at = now() WHERE id = $1", ids[0])
	for page.More {
		if page.Next == "" {
			t.Fatal("a page with more carries no cursor")
		}
		page = listAll(t, c, "?size=3&cursor="+page.Next)
		got = append(got, listedIDs(page)...)
	}
	if !slices.Equal(got, ids) {
		t.Errorf("sessions = %v, want each of %v once, those active at one time by id", got, ids)
	}
}

func TestSessions_ListRefusals(t *testing.T) {
	c := integration.Start(t, integration.Options{}).Client()
	for _, query := range []string{"?sort=active_at", "?filter[saved]=true", "?cursor=nonsense", "?size=0"} {
		c.Get(t, allSessions+query).Problem(t, http.StatusBadRequest)
	}
	if page := listAll(t, c, ""); page.Items == nil || len(page.Items) != 0 {
		t.Errorf("page with no session = %+v, want an empty list", page)
	}
}

func TestSessions_TheRecentIndexMigrationGoesDownAndUp(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	const old, recent = "ix_chat_session_active_at", "ix_chat_session_recent"
	indexes := func(want string, pending int) {
		t.Helper()
		for _, name := range []string{old, recent} {
			n := countRows(t, db, "SELECT count(*) FROM pg_indexes WHERE indexname = $1", name)
			if (n == 1) != (name == want) {
				t.Errorf("indexes named %s = %d, want %s alone", name, n, want)
			}
		}
		if n := countRows(t, db, "SELECT count(*) FROM pg_indexes WHERE indexname = 'ix_chat_interaction_pending'"); n != pending {
			t.Errorf("indexes of the pending calls = %d, want %d", n, pending)
		}
	}
	steps := stepsTo(t, "chat_session_recent")
	indexes(recent, 1)
	stepSchema(t, c, -steps)
	indexes(old, 0)
	stepSchema(t, c, steps)
	indexes(recent, 1)
}

func stepsTo(t *testing.T, name string) int {
	t.Helper()
	ms := data.Migrations().Migrations
	at := slices.IndexFunc(ms, func(m migrate.Migration) bool { return m.Name == name })
	if at < 0 {
		t.Fatalf("the migrations hold no %s", name)
	}
	return len(ms) - at
}

func stepSchema(t *testing.T, c *webtest.Client, steps int) {
	t.Helper()
	c.Post(t, "/admin/database/schema/steps", fmt.Sprintf(`{"set":"app","steps":%d}`, steps)).Expect(t, http.StatusOK)
}
