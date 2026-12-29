//go:build integration

package integration_test

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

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

const saidPath = "/api/sessions/said"

func said(t *testing.T, c *webtest.Client, q, context string, more ...string) web.Page[chat.SaidTurn] {
	t.Helper()
	values := url.Values{"q": {q}, "context": {context}}
	for i := 0; i < len(more); i += 2 {
		values.Set(more[i], more[i+1])
	}
	return webtest.Decode[web.Page[chat.SaidTurn]](t, c.Get(t, saidPath+"?"+values.Encode()), http.StatusOK)
}

func passages(page web.Page[chat.SaidTurn]) []string {
	var out []string
	for _, turn := range page.Items {
		out = append(out, turn.Passage)
	}
	return out
}

func answerSaid(text string) protocol.Item {
	return protocol.Message{Role: protocol.RoleAssistant, Content: []protocol.ContentPart{protocol.OutputText{Text: text}}}
}

func personParts(texts ...string) protocol.Item {
	m := protocol.Message{Role: protocol.RoleUser}
	for _, text := range texts {
		m.Content = append(m.Content, protocol.InputText{Text: text})
	}
	return m
}

func append1(t *testing.T, s *chat.Service, session string, turn agent.Turn) {
	t.Helper()
	if err := s.Append(t.Context(), session, turn); err != nil {
		t.Fatalf("Append: %v", err)
	}
}

func saidRows(t *testing.T, db *pgtest.Database) string {
	t.Helper()
	var rows string
	err := db.Pool.QueryRowContext(t.Context(), "SELECT COALESCE(string_agg(concat_ws('|', session_id, seq, said_at, said), E'\n' ORDER BY session_id, seq), '') FROM chat_said").Scan(&rows)
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestSaid_FindsWordsAndPartsOfThemInWhatAPersonAndTheAgentSaid(t *testing.T) {
	s, _, c := chatService(t)
	harbor := createContext(t, c, explicit(contexts.Root, "harbor"))
	files := createContext(t, c, explicit(harbor.ID, "files"))
	other := createContext(t, c, explicit(contexts.Root, "elsewhere"))
	first, second := createSession(t, c, files.ID), createSession(t, c, other.ID)
	append1(t, s, first.ID, agent.Turn{
		Input:       []protocol.Item{userText("Which Tariffs of 1906 name anchors?")},
		Output:      []protocol.Item{protocol.FunctionCall{ID: "fc_1", Status: protocol.StatusCompleted, CallID: "c1", Name: "search", Arguments: `{"query":"argued"}`}},
		ToolOutputs: []protocol.FunctionCallOutput{{CallID: "c1", Output: `{"hits":["returned"]}`}},
	})
	append1(t, s, first.ID, agent.Turn{Output: []protocol.Item{
		protocol.Reasoning{ID: "rs_1", Summary: []protocol.SummaryText{{Text: "reasoned"}}},
		answerSaid("The harbour's Überfahrt costs 100%."),
	}})
	append1(t, s, second.ID, agent.Turn{Input: []protocol.Item{userText(`tell of a haunted house, "x\y, Null`)}, Output: []protocol.Item{answerSaid("古い幽霊屋敷の話です。The tariffs aside, a_b")}})

	const asks, costs, tells, haunts = "Which Tariffs of 1906 name anchors?", "The harbour's Überfahrt costs 100%.", `tell of a haunted house, "x\y, Null`, "古い幽霊屋敷の話です。The tariffs aside, a_b"
	for _, f := range []struct {
		q, context string
		want       []string
	}{
		{"tariffs", "", []string{haunts, asks}},
		{"TARIFFS", files.ID, []string{asks}},
		{"tariffs", harbor.ID, []string{asks}},
		{"tariffs", contexts.Root, []string{haunts, asks}},
		{"arif chor", "", []string{asks}},
		{"überfahrt", "", []string{costs}},
		{"uberfahrt", "", nil},
		{"幽霊", "", []string{haunts}},
		{"霊屋", "", []string{haunts}},
		{"幽霊屋敷", "", []string{haunts}},
		{"haunted 幽霊", "", []string{tells}},
		{"of a haunted", "", []string{tells}},
		{`HAUNTED house, tell null "X\Y a`, "", []string{tells}},
		{`haunted house, tell null "x\y zz`, "", nil},
		{"haunted tell zzz", "", nil},
		{"00%", "", []string{costs}},
		{"0%s", "", nil},
		{"a_b", "", []string{haunts}},
		{"axb", "", nil},
		{`\\`, "", nil},
		{"anchors harbour", "", nil},
		{"housetell", "", nil},
		{"argued", "", nil},
		{"search", "", nil},
		{"returned", "", nil},
		{"reasoned", "", nil},
		{"elsewhere", "", nil},
	} {
		if got := passages(said(t, c, f.q, f.context)); !slices.Equal(got, f.want) {
			t.Errorf("said by q %q and context %q = %q, want %q", f.q, f.context, got, f.want)
		}
	}

	c.Put(t, sessionsOf(files.ID)+"/"+first.ID, chat.RenameSession{Name: "Dues"}).Expect(t, http.StatusOK)
	turn := said(t, c, "costs", "").Items[0]
	root := chat.ContextStep{ID: contexts.Root, Name: "root"}
	if turn.SessionID != first.ID || turn.Seq != 2 || turn.ContextID != files.ID || turn.Name == nil || *turn.Name != "Dues" || turn.Role != protocol.RoleAssistant || time.Since(turn.SaidAt).Abs() > time.Hour ||
		!slices.Equal(turn.Path, []chat.ContextStep{root, {ID: harbor.ID, Name: "harbor"}, {ID: files.ID, Name: "files"}}) {
		t.Errorf("turn = %+v, want the answer's place: its session by id and name, turn, and contexts", turn)
	}
	for _, query := range []string{"", "?q=a", "?q=%E7%A5%9E", "?q=ab&sort=said_at", "?q=ab&role=user", "?q=ab&cursor=nonsense", "?q=ab&context=harbor"} {
		_ = c.Get(t, saidPath+query).Problem(t, http.StatusBadRequest)
	}
	_ = c.Get(t, saidPath+"?q=ab&context="+first.ID).Problem(t, http.StatusNotFound)
}

func TestSaid_NeitherANewTurnNorAMigratedOneGivesASubAgentsWords(t *testing.T) {
	s, db, c := chatService(t)
	at := createContext(t, c, explicit(contexts.Root, "desk")).ID
	session := createSession(t, c, at).ID
	append1(t, s, session, agent.Turn{Input: []protocol.Item{userText("summarize the meadow")}})
	child := insertChild(t, db, session, at, "c1", chat.ChildFinished)
	append1(t, s, child, agent.Turn{Input: []protocol.Item{userText("instructed")}, Output: []protocol.Item{answerSaid("concluded")}})

	result := func(id, content string) string {
		raw, err := json.Marshal(struct {
			SubagentID string `json:"subagent_id"`
			Target     string `json:"target"`
			Name       string `json:"name"`
			Status     string `json:"status"`
			Content    string `json:"content"`
		}{id, at, "meadow.md", "finished", content})
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	stranger := createSession(t, c, at).ID
	append1(t, s, session, agent.Turn{Input: []protocol.Item{userText(result(child, "delivered"))}, Output: []protocol.Item{answerSaid("It is saved.")}})
	append1(t, s, session, agent.Turn{Input: []protocol.Item{userText(result(child, "delivered alone"))}})
	append1(t, s, session, agent.Turn{Input: []protocol.Item{
		userText("(service) This message was sent to sub-agent " + child + ", which is stopped:\n\nand the brook:\n\nplease"),
		userText("(service) This message was sent to sub-agent " + stranger + ", which is quoted:\n\nby me"),
	}})
	append1(t, s, session, agent.Turn{Input: []protocol.Item{userText(result(stranger, "pasted"))}})
	append1(t, s, session, agent.Turn{Input: []protocol.Item{
		userText(strings.Replace(result(child, "waxed"), `"finished"`, `"polished"`, 1)),
		userText(strings.Replace(result(child, "waned"), `{`, `{"extra":1,`, 1)),
		userText(strings.Replace(result(child, "wended"), `"content"`, `"extra":"","content"`, 1)),
		userText("(service) This message was sent to sub-agent " + child + ", which is polished:\n\nwandering"),
		personParts(result(child, "wove")[:20], result(child, "wove")[20:]),
		userText(result(child, `whispered "\" and`+"\x00\n\u2028<b>")),
	}})
	append1(t, s, session, agent.Turn{
		Input: []protocol.Item{
			protocol.Message{Role: protocol.RoleSystem, Content: []protocol.ContentPart{protocol.InputText{Text: "governed"}}},
			protocol.Message{Role: protocol.RoleDeveloper, Content: []protocol.ContentPart{protocol.InputText{Text: "commanded"}}},
			protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{
				protocol.InputText{Text: "split be"}, protocol.InputImage{ImageURL: "data:image/png;base64,pictured"}, protocol.InputText{Text: "tween parts"},
			}},
		},
		Output: []protocol.Item{protocol.Message{Role: protocol.RoleAssistant, Content: []protocol.ContentPart{
			protocol.OutputText{Text: "answered in two "}, protocol.Refusal{Refusal: "declined"}, protocol.OutputText{Text: "halves"},
		}}},
	})
	exec(t, db.Pool, `INSERT INTO chat_turn (session_id, seq, items) VALUES ($1, 9, '[{"type":"message","role":"user"},{"type":"message","role":"user","content":"bare"},{"type":"unknown"},7]')`, stranger)

	found := func(when string) {
		t.Helper()
		for q, want := range map[string]int{
			"meadow": 3, "saved": 1, "brook please": 1, "quoted": 1, "pasted": 1,
			"waxed polished waned extra wended wandering wove": 1, "split between": 1, "two halves": 1,
			"governed": 0, "commanded": 0, "pictured": 0, "declined": 0, "whispered": 0, "delivered": 0, "stopped": 0, "instructed": 0, "concluded": 0, "bare": 0, child: 1,
		} {
			if got := said(t, c, q, "").Items; len(got) != want {
				t.Errorf("%s: turns by %q = %+v, want %d", when, q, got, want)
			}
		}
		if got := said(t, c, "brook", "").Items; len(got) != 1 || got[0].Passage != "and the brook: please" {
			t.Errorf("%s: the redirected message = %+v, want the person's words alone", when, got)
		}
	}
	found("new turns")
	written := saidRows(t, db)
	steps := stepsTo(t, "chat_said")
	stepSchema(t, c, -steps)
	stepSchema(t, c, steps)
	found("migrated turns")
	if migrated := saidRows(t, db); migrated != written || written == "" {
		t.Errorf("rows after the migration = %q, want them as the appends wrote them, %q", migrated, written)
	}

	up := data.Migrations().Migrations[len(data.Migrations().Migrations)-steps].Up
	_, insert, _ := strings.Cut(up, "\nINSERT INTO chat_said")
	insert, _, _ = strings.Cut(insert, ";\n")
	exec(t, db.Pool, "DELETE FROM chat_said WHERE seq > 2")
	exec(t, db.Pool, "INSERT INTO chat_said"+insert+" ON CONFLICT DO NOTHING")
	if filled := saidRows(t, db); filled != written {
		t.Errorf("rows after the missing turns were added = %q, want %q", filled, written)
	}
}

func TestSaid_ADeletedChatsWordsAreGoneWithIt(t *testing.T) {
	s, db, c := chatService(t)
	at := createContext(t, c, explicit(contexts.Root, "leaving"))
	alone, within := createSession(t, c, contexts.Root).ID, createSession(t, c, at.ID).ID
	for _, id := range []string{alone, within} {
		append1(t, s, id, agent.Turn{Input: []protocol.Item{userText("forget me")}})
	}
	for i, path := range []string{sessionsOf(contexts.Root) + "/" + alone, "/api/contexts/" + at.ID} {
		if got := len(said(t, c, "forget", "").Items); got != 2-i {
			t.Fatalf("turns before delete %d = %d, want %d", i+1, got, 2-i)
		}
		c.Delete(t, path).Expect(t, http.StatusNoContent)
		if kept := countRows(t, db, "SELECT count(*) FROM chat_said"); kept != 1-i {
			t.Errorf("rows after delete %d = %d, want %d", i+1, kept, 1-i)
		}
	}
	if got := passages(said(t, c, "forget", "")); got != nil {
		t.Errorf("said after the deletes = %q, want nothing", got)
	}
}

func TestSaid_PagesByCursorPastTurnsOfOneTime(t *testing.T) {
	s, db, c := chatService(t)
	session, other := createSession(t, c, contexts.Root).ID, createSession(t, c, contexts.Root).ID
	for range 3 {
		append1(t, s, session, agent.Turn{Input: []protocol.Item{userText("again")}})
		append1(t, s, other, agent.Turn{Input: []protocol.Item{userText("again")}})
	}
	exec(t, db.Pool, "UPDATE chat_said SET said_at = now()")
	type place struct {
		session string
		seq     int
	}
	var got []place
	page := said(t, c, "again", "", "size", "2")
	for {
		for _, turn := range page.Items {
			got = append(got, place{turn.SessionID, turn.Seq})
		}
		if page.Total != nil {
			t.Errorf("total = %d, want none counted", *page.Total)
		}
		if !page.More || len(got) > 6 {
			break
		}
		page = said(t, c, "again", "", "size", "2", "cursor", page.Next)
	}
	if want := []place{{other, 3}, {other, 2}, {other, 1}, {session, 3}, {session, 2}, {session, 1}}; !slices.Equal(got, want) {
		t.Errorf("turns = %v, want each once, %v", got, want)
	}
}

func TestSaid_ASearchThatTakesTooLongIsEndedInTheDatabase(t *testing.T) {
	db := integration.Database(t)
	integration.Start(t, integration.Options{Database: db})
	d := data.New(db.Session(), query.MustCatalog(query.Patterns()))
	events := integration.Recorder(t)
	tree := contexts.New(d, items.FilterFields(d), events)
	its := items.New(d, integration.Objects(t, integration.BucketName(t)), tree, events, "")
	policy := chatPolicy
	policy.SaidLimit = 200 * time.Millisecond
	s := chat.New(d, tree, its, search.New(d, its, nil, slog.New(slog.DiscardHandler), searchPolicy), events, integration.Broker(t), policy)

	hold, err := db.Pool.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = hold.Rollback() }()
	exec(t, hold, "LOCK TABLE chat_said IN ACCESS EXCLUSIVE MODE")
	q := web.Query{Page: 1, Size: 5, Filters: []web.Filter{{Field: "q", Values: []string{"slow"}}}}
	if _, _, err := s.Said(t.Context(), q); !errors.Is(err, chat.ErrSaidTooLong) {
		t.Errorf("Said = %v, want ErrSaidTooLong", err)
	}
	if n := countRows(t, db, "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'active' AND query LIKE '%chat_said%' AND pid <> pg_backend_pid()"); n != 0 {
		t.Errorf("searches that still run in the database = %d, want none", n)
	}
	if err := hold.Rollback(); err != nil {
		t.Fatal(err)
	}
	if page, _, err := s.Said(t.Context(), q); err != nil || len(page) != 0 {
		t.Errorf("Said afterwards = %v, %v, want an empty page", page, err)
	}
}
