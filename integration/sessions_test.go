//go:build integration

package integration_test

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-core/process/processtest"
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
	if s := page.Items[0]; s.Saved || s.ExpiresAt != nil {
		t.Errorf("the unsaved session = %+v, want no expiry", s)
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

func TestSessions_AnOldUnsavedSessionOutlivesEverySweep(t *testing.T) {
	db := integration.Database(t)
	env := []string{"MIKOSHI_SWEEP_SESSIONS_INTERVAL=50ms", "MIKOSHI_SWEEP_SESSIONS_AGE=1ms"}
	for _, name := range []string{"EXPIRED_UPLOADS", "PENDING_BLOBS", "ORPHAN_BLOBS", "OUTBOX_MESSAGES", "INBOX_MESSAGES"} {
		env = append(env, "MIKOSHI_SWEEP_"+name+"_INTERVAL=50ms")
	}
	env = append(env, "MIKOSHI_SWEEP_OUTBOX_MESSAGES_AGE=1ms")
	c := integration.Start(t, integration.Options{Database: db, Env: env}).Client()
	at := createContext(t, c, explicit(contexts.Root, "kept")).ID
	unsaved, saved, empty := createSession(t, c, at).ID, createSession(t, c, at).ID, createSession(t, c, at).ID
	c.Put(t, sessionsOf(at)+"/"+saved+"/saved", nil).Expect(t, http.StatusNoContent)
	pendingCall(t, db, unsaved)
	queueMessage(t, db, unsaved, "a person's words")
	child := insertChild(t, db, unsaved, at, "c1", chat.ChildFinished)
	for _, id := range []string{unsaved, saved, empty, child} {
		activeAgo(t, db, id, 10*365*24*time.Hour)
	}

	for range 3 {
		exec(t, db.Pool, `INSERT INTO upload (id, media_type, digest, name, expires_at)
			VALUES ('expired', 'text/plain', repeat('0', 64), 'f.txt', now() - interval '1 hour')`)
		processtest.WaitFor(t, "a sweep of the expired upload and the published events", func() bool {
			return countRows(t, db, "SELECT (SELECT count(*) FROM upload) + (SELECT count(*) FROM messaging_outbox)") == 0
		})
	}
	if got := listedIDs(listAll(t, c, "")); len(got) != 3 || !exists(t, db, child) {
		t.Fatalf("sessions after the sweeps = %v, want the three and the child", got)
	}
	if got := queuedCount(t, db, unsaved); got != 1 {
		t.Errorf("queued messages = %d, want the person's one", got)
	}
	for name, path := range map[string]string{"every context's read": allSessions, "the context's read": sessionsOf(at)} {
		for _, item := range webtest.Decode[web.Page[map[string]json.RawMessage]](t, c.Get(t, path), http.StatusOK).Items {
			if got := string(item["expires_at"]); got != "null" {
				t.Errorf("expires_at in %s = %q, want null for a session that never expires", name, got)
			}
		}
	}
	for _, id := range []string{unsaved, saved, empty} {
		read := webtest.Decode[map[string]json.RawMessage](t, c.Get(t, sessionsOf(at)+"/"+id), http.StatusOK)
		if got := string(read["expires_at"]); got != "null" {
			t.Errorf("expires_at in the session's own read = %q, want null", got)
		}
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

	all := listAll(t, c, "")
	if filtered := listAll(t, c, "?context="+at); !reflect.DeepEqual(filtered, all) {
		t.Errorf("sessions of their one context = %+v, want them as they are among all, %+v", filtered, all)
	}
	for _, s := range all.Items {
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

func TestSessions_FilteredByAContextAndByWordsOfTheirNames(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	harbor := createContext(t, c, explicit(contexts.Root, "Harbor"))
	files := createContext(t, c, explicit(harbor.ID, "Überfahrt 100%"))
	other := createContext(t, c, explicit(contexts.Root, "Elsewhere"))
	named := func(at, name string) string {
		id := createSession(t, c, at).ID
		if name != "" {
			c.Put(t, sessionsOf(at)+"/"+id, []byte(fmt.Sprintf(`{"name":%q}`, name))).Expect(t, http.StatusOK)
		}
		return id
	}
	top := named(contexts.Root, "Where the ships go")
	at := named(harbor.ID, "Tariffs of 1906")
	unnamed := named(files.ID, "")
	deep := named(files.ID, "a_b tariffs")
	away := named(other.ID, "The harbor's tariffs")
	insertChild(t, db, at, harbor.ID, "c1", chat.ChildFinished)
	for i, id := range []string{top, at, unnamed, deep, away} {
		activeAgo(t, db, id, time.Duration(5-i)*time.Hour)
	}

	for _, f := range []struct {
		q, context string
		want       []string
	}{
		{"", "", []string{away, deep, unnamed, at, top}},
		{"", harbor.ID, []string{deep, unnamed, at}},
		{"", files.ID, []string{deep, unnamed}},
		{"", contexts.Root, []string{away, deep, unnamed, at, top}},
		{"HARBOR", "", []string{away, deep, unnamed, at}},
		{" tariffs \t harbor ", "", []string{away, deep, at}},
		{"tariffs", harbor.ID, []string{deep, at}},
		{"arif", files.ID, []string{deep}},
		{"überfahrt", "", []string{deep, unnamed}},
		{"uberfahrt", "", nil},
		{"%", "", []string{deep, unnamed}},
		{"a_b", "", []string{deep}},
		{"axb", "", nil},
		{`\`, "", nil},
		{"_", "", []string{deep}},
		{"root", "", nil},
		{"harborüber", "", nil},
		{"tariffs nowhere", "", nil},
		{"  ", "", []string{away, deep, unnamed, at, top}},
	} {
		page, total := listAll(t, c, "?"+url.Values{"q": {f.q}, "context": {f.context}}.Encode()), -1
		if page.Total != nil {
			total = *page.Total
		}
		if got := listedIDs(page); !slices.Equal(got, f.want) || total != len(f.want) {
			t.Errorf("sessions by q %q and context %q = %v of %d, want %v", f.q, f.context, got, total, f.want)
		}
	}

	filter := "?size=1&" + url.Values{"q": {"tariffs"}, "context": {harbor.ID}}.Encode()
	page := listAll(t, c, filter)
	got := listedIDs(page)
	for page.More {
		page = listAll(t, c, filter+"&cursor="+url.QueryEscape(page.Next))
		got = append(got, listedIDs(page)...)
	}
	if want := []string{deep, at}; !slices.Equal(got, want) {
		t.Errorf("sessions paged under a filter = %v, want %v", got, want)
	}

	first := listAll(t, c, "?size=1&q=harbor")
	next := "&cursor=" + url.QueryEscape(first.Next)
	if got, want := listedIDs(listAll(t, c, "?q=arif"+next)), []string{deep, at}; !slices.Equal(got, want) {
		t.Errorf("sessions by another filter from a cursor = %v, want those after it that this filter leaves, %v", got, want)
	}
	_ = c.Get(t, allSessions+"?size=1"+next).Problem(t, http.StatusBadRequest)

	c.Delete(t, sessionsOf(files.ID)+"/"+deep).Expect(t, http.StatusNoContent)
	if got := listedIDs(listAll(t, c, "?q=a_b")); got != nil {
		t.Errorf("sessions by a deleted one's words = %v, want none", got)
	}
}

func TestSessions_ListRefusals(t *testing.T) {
	c := integration.Start(t, integration.Options{}).Client()
	for _, query := range []string{"?sort=active_at", "?filter[saved]=true", "?cursor=nonsense", "?size=0", "?context=harbor", "?q[like]=a", "?q=%00"} {
		_ = c.Get(t, allSessions+query).Problem(t, http.StatusBadRequest)
	}
	_ = c.Get(t, allSessions+"?context="+uuid.NewV7().String()).Problem(t, http.StatusNotFound)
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

func nameOf(s chat.Session) string {
	if s.Name == nil {
		return "<null>"
	}
	return *s.Name
}

func TestSessions_AMessageNamesAnUnnamedSessionAndARenameStands(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t, textReply(t, "By the pier."), textReply(t, "At noon."), textReply(t, "Yes."))
	s := integration.Start(t, agentOptions(db, endpoint))
	c := s.Client()
	at := createContext(t, c, explicit(contexts.Root, "names")).ID
	say := func(id, text string) {
		t.Helper()
		if _, err := openStream(t, t.Context(), s, messagesOf(at, id), text).rest(); err != nil {
			t.Fatal(err)
		}
	}
	rename := func(id, name string) chat.Session {
		t.Helper()
		return webtest.Decode[chat.Session](t, c.Put(t, sessionsOf(at)+"/"+id, chat.RenameSession{Name: name}), http.StatusOK)
	}

	first := createSession(t, c, at)
	if first.Name != nil {
		t.Errorf("name of a new session = %q, want none", *first.Name)
	}
	say(first.ID, "Where  is\nthe harbor?")
	if got := nameOf(readSession(t, c, at, first.ID).Session); got != "Where is the harbor?" {
		t.Errorf("name after the first message = %q", got)
	}
	say(first.ID, "And when?")
	if got := nameOf(readSession(t, c, at, first.ID).Session); got != "Where is the harbor?" {
		t.Errorf("name after the second message = %q, want the first's", got)
	}

	before := readSession(t, c, at, first.ID)
	renamed := rename(first.ID, "  The\tharbor ")
	if nameOf(renamed) != "The harbor" || !renamed.ActiveAt.Equal(before.ActiveAt) || renamed.ExpiresAt != nil {
		t.Errorf("renamed = %+v, want the name on one line and the times of %+v", renamed, before.Session)
	}
	early := createSession(t, c, at)
	rename(early.ID, "Named first")
	say(early.ID, "A message after the name")
	for id, want := range map[string]string{first.ID: "The harbor", early.ID: "Named first"} {
		if got := nameOf(readSession(t, c, at, id).Session); got != want {
			t.Errorf("name read = %q, want %q", got, want)
		}
	}
	page := webtest.Decode[web.Page[chat.Session]](t, c.Get(t, sessionsOf(at)), http.StatusOK)
	all := listAll(t, c, "")
	if len(page.Items) != 2 || len(all.Items) != 2 {
		t.Fatalf("sessions = %d of the context, %d of all, want 2 in each", len(page.Items), len(all.Items))
	}
	if nameOf(page.Items[1]) != "The harbor" || nameOf(all.Items[1].Session) != "The harbor" || nameOf(all.Items[0].Session) != "Named first" {
		t.Errorf("names in the lists = %v, %v", page.Items, all.Items)
	}
}

func TestSessions_AQueuedMessageNamesTheSession(t *testing.T) {
	db := integration.Database(t)
	s := integration.Start(t, agentOptions(db, agentEndpoint(t)))
	c := s.Client()
	at := createContext(t, c, explicit(contexts.Root, "held")).ID
	session := createSession(t, c, at)
	exec(t, db.Pool, "UPDATE chat_session SET lease_holder = 'other', lease_expires_at = now() + interval '1 hour' WHERE id = $1", session.ID)
	c.Post(t, messagesOf(at, session.ID), chat.SendMessage{Text: "queued first"}).Expect(t, http.StatusAccepted)
	if got := nameOf(readSession(t, c, at, session.ID).Session); got != "queued first" {
		t.Errorf("name = %q, want the queued message's beginning", got)
	}
}

func TestSessions_AMessageToASubAgentDoesNotNameTheSession(t *testing.T) {
	db := integration.Database(t)
	s := integration.Start(t, agentOptions(db, agentEndpoint(t)))
	c := s.Client()
	at := createContext(t, c, explicit(contexts.Root, "addressed")).ID
	session := createSession(t, c, at)
	path := messagesOf(at, session.ID)
	exec(t, db.Pool, holding("1 hour"), session.ID)
	for i, status := range []chat.ChildStatus{chat.ChildRunning, chat.ChildPaused, chat.ChildFinished} {
		child := insertChild(t, db, session.ID, at, fmt.Sprintf("c%d", i), status)
		c.Post(t, path, chat.SendMessage{Text: "for the sub-agent", To: child}).Expect(t, http.StatusAccepted)
		if got := nameOf(readSession(t, c, at, session.ID).Session); got != "<null>" {
			t.Errorf("name after a message to a %s sub-agent = %q, want none", status, got)
		}
	}
	c.Post(t, path, chat.SendMessage{Text: "for the chat"}).Expect(t, http.StatusAccepted)
	if got := nameOf(readSession(t, c, at, session.ID).Session); got != "for the chat" {
		t.Errorf("name = %q, want the first message to the main agent", got)
	}
}

func TestSessions_RenameRefusals(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	at := createContext(t, c, explicit(contexts.Root, "refused")).ID
	other := createContext(t, c, explicit(contexts.Root, "other")).ID
	session := createSession(t, c, at)
	child := insertChild(t, db, session.ID, at, "c1", chat.ChildFinished)
	in := chat.RenameSession{Name: "x"}
	for name, tc := range map[string]struct {
		path   string
		body   any
		status int
	}{
		"a blank name":              {sessionsOf(at) + "/" + session.ID, chat.RenameSession{Name: " \n"}, http.StatusBadRequest},
		"no name":                   {sessionsOf(at) + "/" + session.ID, `{}`, http.StatusBadRequest},
		"an unknown member":         {sessionsOf(at) + "/" + session.ID, `{"name":"x","saved":true}`, http.StatusBadRequest},
		"a malformed id":            {sessionsOf(at) + "/one", in, http.StatusBadRequest},
		"another context's session": {sessionsOf(other) + "/" + session.ID, in, http.StatusNotFound},
		"a child session":           {sessionsOf(at) + "/" + child, in, http.StatusNotFound},
		"an unknown session":        {sessionsOf(at) + "/" + uuid.NewV7().String(), in, http.StatusNotFound},
	} {
		t.Run(name, func(t *testing.T) { _ = c.Put(t, tc.path, tc.body).Problem(t, tc.status) })
	}
	if got := countRows(t, db, "SELECT count(*) FROM chat_session WHERE name IS NOT NULL"); got != 0 {
		t.Errorf("sessions named by a refused rename = %d", got)
	}
}

func TestSessions_TheOpeningMigrationNamesTheSessionsThatHoldAMessage(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	at := createContext(t, c, explicit(contexts.Root, "older")).ID
	steps := stepsTo(t, "chat_session_opening")
	stepSchema(t, c, -steps)
	session := func(items ...string) string {
		id := uuid.NewV7().String()
		exec(t, db.Pool, "INSERT INTO chat_session (id, context_id) VALUES ($1, $2)", id, at)
		for i, turn := range items {
			exec(t, db.Pool, "INSERT INTO chat_turn (session_id, seq, items) VALUES ($1, $2, $3)", id, i+1, turn)
		}
		return id
	}
	user := func(parts ...string) string {
		var content []map[string]string
		for _, p := range parts {
			content = append(content, map[string]string{"type": "input_text", "text": p})
		}
		raw, err := json.Marshal(map[string]any{"type": "message", "role": "user", "content": content})
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	long := strings.Repeat("é", 81)
	want := map[string]string{
		session("["+user(" Where\n is  it?")+"]", "["+user("later")+"]"):                                      "Where is it?",
		session(`[{"type":"function_call_output","call_id":"c","output":"x"},` + user("two ", "parts") + "]"): "two parts",
		session("[" + user(long) + "]"):       strings.Repeat("é", 79) + "…",
		session("[" + user(long[:160]) + "]"): long[:160],
		session("[" + user("  \n ") + "]"):    "<null>",
		session(`[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"no"}]}]`): "<null>",
		session(): "<null>",
	}
	queued := session()
	queueMessage(t, db, queued, "waiting")
	want[queued] = "waiting"
	parent := session("[" + user("parent") + "]")
	want[parent] = "parent"
	child := insertChild(t, db, parent, at, "c1", chat.ChildFinished)
	exec(t, db.Pool, "UPDATE chat_session SET name = 'harbor facts' WHERE id = $1", child)

	stepSchema(t, c, steps)
	for _, s := range listAll(t, c, "").Items {
		if got := nameOf(s.Session); got != want[s.ID] {
			t.Errorf("name = %q, want %q", got, want[s.ID])
		}
	}
	names := func() int {
		return countRows(t, db, "SELECT count(*) FROM chat_session WHERE name IS NOT NULL")
	}
	if got := names(); got != 7 {
		t.Errorf("named sessions = %d, want 7, the child among them", got)
	}
	stepSchema(t, c, -steps)
	if got := names(); got != 1 {
		t.Errorf("named sessions after the migration goes down = %d, want the child alone", got)
	}
}

func holding(ago string) string {
	return "UPDATE chat_session SET lease_holder = 'other', lease_expires_at = now() + interval '" + ago + "' WHERE id = $1"
}

func TestSessions_DeleteTakesTheSessionWithAllItHoldsAndLeavesTheOthers(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	at := createContext(t, c, explicit(contexts.Root, "gone")).ID
	fill := func() string {
		id := createSession(t, c, at).ID
		pendingCall(t, db, id)
		queueMessage(t, db, id, "waiting")
		child := insertChild(t, db, id, at, "c1", chat.ChildPaused)
		pendingCall(t, db, child)
		exec(t, db.Pool, "INSERT INTO chat_child_result (id, session_id, result) VALUES (gen_random_uuid(), $1, 'held')", child)
		return id
	}
	counts := func() map[string]int {
		out := map[string]int{}
		for _, table := range []string{"chat_session", "chat_turn", "chat_queued_message", "chat_interaction", "chat_child_result"} {
			out[table] = countRows(t, db, "SELECT count(*) FROM "+table)
		}
		return out
	}
	kept := fill()
	one := counts()
	saved := fill()
	c.Put(t, sessionsOf(at)+"/"+saved+"/saved", nil).Expect(t, http.StatusNoContent)
	expired := fill()
	exec(t, db.Pool, holding("-1 second"), expired)

	for name, id := range map[string]string{"a saved session with a call waiting": saved, "a session whose lease expired": expired} {
		c.Delete(t, sessionsOf(at)+"/"+id).Expect(t, http.StatusNoContent)
		_ = c.Get(t, sessionsOf(at)+"/"+id).Problem(t, http.StatusNotFound)
		_ = c.Delete(t, sessionsOf(at)+"/"+id).Problem(t, http.StatusNotFound)
		_ = c.Post(t, messagesOf(at, id), chat.SendMessage{Text: "hello?"}).Problem(t, http.StatusServiceUnavailable)
		if t.Failed() {
			t.Fatalf("after deleting %s", name)
		}
	}
	if got := counts(); !maps.Equal(got, one) {
		t.Errorf("rows left = %v, want the kept session's alone, %v", got, one)
	}
	if got := listedIDs(listAll(t, c, "")); !slices.Equal(got, []string{kept}) {
		t.Errorf("sessions left = %v, want %s", got, kept)
	}
}

func TestSessions_DeleteRefusals(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	at := createContext(t, c, explicit(contexts.Root, "refused")).ID
	other := createContext(t, c, explicit(contexts.Root, "other")).ID
	session := createSession(t, c, at)
	child := insertChild(t, db, session.ID, at, "c1", chat.ChildRunning)
	held := createSession(t, c, at)
	exec(t, db.Pool, holding("1 hour"), held.ID)
	for name, tc := range map[string]struct {
		path   string
		status int
	}{
		"a malformed id":            {sessionsOf(at) + "/one", http.StatusBadRequest},
		"another context's session": {sessionsOf(other) + "/" + session.ID, http.StatusNotFound},
		"a child session":           {sessionsOf(at) + "/" + child, http.StatusNotFound},
		"an unknown session":        {sessionsOf(at) + "/" + uuid.NewV7().String(), http.StatusNotFound},
		"a held session":            {sessionsOf(at) + "/" + held.ID, http.StatusConflict},
		"a held one of another":     {sessionsOf(other) + "/" + held.ID, http.StatusNotFound},
	} {
		t.Run(name, func(t *testing.T) { _ = c.Delete(t, tc.path).Problem(t, tc.status) })
	}
	if got := countRows(t, db, "SELECT count(*) FROM chat_session"); got != 3 {
		t.Errorf("sessions = %d, want all 3", got)
	}
}

func TestSessions_DeleteWhileAnAnswerStreamsIsRefusedAndTheAnswerEnds(t *testing.T) {
	db := integration.Database(t)
	gate := new(aitest.Gate)
	reply := textReply(t, "By the pier.")
	reply.Hold = gate
	s := integration.Start(t, agentOptions(db, agentEndpoint(t, reply)))
	c := s.Client()
	at := createContext(t, c, explicit(contexts.Root, "streaming")).ID
	session := createSession(t, c, at)
	path := sessionsOf(at) + "/" + session.ID

	st := openStream(t, t.Context(), s, messagesOf(at, session.ID), "Where?")
	gate.Await(t, 1)
	_ = c.Delete(t, path).Problem(t, http.StatusConflict)
	gate.Open()
	events, err := st.rest()
	if err != nil {
		t.Fatal(err)
	}
	if names := eventNames(events); len(names) == 0 || names[len(names)-1] != chat.EventDone {
		t.Errorf("events = %v, want the answer whole", names)
	}
	if got := len(readSession(t, c, at, session.ID).Turns); got != 1 {
		t.Errorf("turns = %d, want the answer's", got)
	}
	processtest.WaitFor(t, "the lease released", func() bool { return !leased(t, db, session.ID) })
	c.Delete(t, path).Expect(t, http.StatusNoContent)
}

func TestSessions_ADeleteAndAMessageAtOnceFollowOneAnother(t *testing.T) {
	db := integration.Database(t)
	s := integration.Start(t, agentOptions(db, agentEndpoint(t)))
	c := s.Client()
	at := createContext(t, c, explicit(contexts.Root, "races")).ID
	blocked := func() bool { return countRows(t, db, "SELECT count(*) FROM pg_locks WHERE NOT granted") > 0 }
	for _, tc := range []struct {
		name, first string
		send        func(id string) *webtest.Response
		status      int
		left        int
	}{
		{
			"a message takes the lease while the delete waits", holding("1 hour"),
			func(id string) *webtest.Response { return c.Delete(t, sessionsOf(at)+"/"+id) }, http.StatusConflict, 1,
		},
		{
			"a delete removes the session while a message waits", "DELETE FROM chat_session WHERE id = $1",
			func(id string) *webtest.Response {
				return c.Post(t, messagesOf(at, id), chat.SendMessage{Text: "still there?"})
			}, http.StatusNotFound, 0,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := createSession(t, c, at).ID
			tx, err := db.Pool.BeginTx(t.Context(), nil)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = tx.Rollback() }()
			if _, err := tx.ExecContext(t.Context(), tc.first, id); err != nil {
				t.Fatal(err)
			}
			answered := make(chan *webtest.Response, 1)
			go func() { answered <- tc.send(id) }()
			processtest.WaitFor(t, "the request waiting on the row", blocked)
			if err := tx.Commit(); err != nil {
				t.Fatal(err)
			}
			_ = (<-answered).Problem(t, tc.status)
			if got := countRows(t, db, "SELECT count(*) FROM chat_session WHERE id = $1", id); got != tc.left {
				t.Errorf("sessions left = %d, want %d", got, tc.left)
			}
		})
	}
}
