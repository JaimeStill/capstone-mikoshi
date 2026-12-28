package chat_test

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"log/slog"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/memory"
	"github.com/standards-lab/go-messaging/outbox"
	msgpg "github.com/standards-lab/go-messaging/postgres"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const (
	contextID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c1"
	sessionID = "0190a5d1-7a2b-7c3d-8e4f-0000000000a1"
	itemID    = "0190a5d1-7a2b-7c3d-8e4f-0000000000e1"
	requestID = "req-0190a5d1"
)

var stamp = time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)

var policy = chat.Options{ReadTextCap: 1 << 10, ExtractTextCap: 1 << 10, EventTextCap: 1 << 10, Reads: web.Limits{DefaultSize: 2, MaxSize: 3}, SessionAge: 30 * 24 * time.Hour}

func service(t *testing.T, responses ...sqltest.Response) (*chat.Service, *sqltest.Recorder) {
	t.Helper()
	return serviceWith(t, policy, responses...)
}

func serviceWith(t *testing.T, opts chat.Options, responses ...sqltest.Response) (*chat.Service, *sqltest.Recorder) {
	t.Helper()
	return serviceOver(t, memory.New(), opts, responses...)
}

func serviceOver(t *testing.T, history messaging.History, opts chat.Options, responses ...sqltest.Response) (*chat.Service, *sqltest.Recorder) {
	t.Helper()
	pool, rec := sqltest.Open(t, responses...)
	db := data.New(sqlate.Wrap(pool, sqltest.ReturningDialect{}), query.MustCatalog(query.Patterns()))
	tree := contexts.New(db, items.FilterFields(db), nil)
	events := recorder(t)
	scope := items.New(db, nil, tree, events, "")
	finder := search.New(db, scope, nil, slog.New(slog.DiscardHandler), search.Options{RRFK: 60, Candidates: 10, DefaultSize: 2, MaxSize: 3})
	return chat.New(db, tree, scope, finder, events, history, opts), rec
}

func recorder(t *testing.T) *chat.Recorder {
	t.Helper()
	ob, err := outbox.New(msgpg.Outbox())
	if err != nil {
		t.Fatal(err)
	}
	return outboxtest.Stamped(ob.Sink())
}

func sameOps(t *testing.T, rec *sqltest.Recorder, want ...sqltest.Op) {
	t.Helper()
	if got := rec.Ops(); !slices.Equal(got, want) {
		t.Errorf("ops = %v, want %v", got, want)
	}
}

func callsTo(rec *sqltest.Recorder, prefix string) []sqltest.Call {
	var out []sqltest.Call
	for _, c := range rec.Calls() {
		if strings.HasPrefix(c.SQL, prefix) {
			out = append(out, c)
		}
	}
	return out
}

func affected(n int64) sqltest.Response { return sqltest.Response{Affected: n} }

func eventWritten() sqltest.Response { return sqltest.Response{Affected: 1} }

var sessionColumns = []string{"id", "context_id", "name", "saved", "created_at", "active_at"}

func sessionRows(ids ...string) sqltest.Response {
	r := sqltest.Response{Columns: sessionColumns}
	for _, id := range ids {
		r.Rows = append(r.Rows, []driver.Value{id, contextID, nil, false, stamp, stamp})
	}
	return r
}

func turnRows(items ...string) sqltest.Response {
	r := sqltest.Response{Columns: []string{"seq", "items", "created_at"}}
	for i, raw := range items {
		r.Rows = append(r.Rows, []driver.Value{int64(i + 1), []byte(raw), stamp})
	}
	return r
}

const (
	begin    = sqltest.OpBegin
	q        = sqltest.OpQuery
	x        = sqltest.OpExec
	commit   = sqltest.OpCommit
	rollback = sqltest.OpRollback
)

var _ agent.Store = (*chat.Service)(nil)

func contextRow() sqltest.Response {
	return sqltest.Response{
		Columns: []string{"id", "parent_id", "name", "kind", "filter", "created_at"},
		Rows:    [][]driver.Value{{contextID, contexts.Root, "c", "explicit", nil, stamp}},
	}
}

func none() sqltest.Response { return sqltest.Response{Columns: []string{"id"}} }

func foreignKey(constraint string) sqltest.Response {
	return sqltest.Response{Err: &sqlate.ConstraintError{Constraint: constraint, Class: sqlate.ErrForeignKeyViolation, Err: errors.New("missing")}}
}

func TestService_CreateInsertsASessionUnderTheContext(t *testing.T) {
	s, rec := service(t, sessionRows(sessionID), eventWritten())
	got, err := s.Create(t.Context(), contextID)
	if err != nil {
		t.Fatal(err)
	}
	if got.ID != sessionID || got.ContextID != contextID || got.Saved || !got.CreatedAt.Equal(stamp) {
		t.Errorf("session = %+v, want the inserted one", got)
	}
	insert := callsTo(rec, "INSERT INTO chat_session")
	if len(insert) != 1 || insert[0].Args[1] != contextID {
		t.Fatalf("insert = %+v, want one under the context", insert)
	}
	if id, ok := insert[0].Args[0].(string); !ok || id == "" || id == contextID {
		t.Errorf("minted id = %v, want a fresh UUID", insert[0].Args[0])
	}
}

func TestService_CreateUnderAnUnknownContextIsErrContextNotFound(t *testing.T) {
	s, _ := service(t, foreignKey("fk_chat_session_context"))
	if _, err := s.Create(t.Context(), contextID); !errors.Is(err, chat.ErrContextNotFound) {
		t.Errorf("Create = %v, want ErrContextNotFound", err)
	}
}

func TestService_RefusesAMalformedID(t *testing.T) {
	s, rec := service(t)
	ctx := t.Context()
	checks := map[string]error{}
	_, checks["Create"] = s.Create(ctx, "x")
	_, _, checks["Sessions"] = s.Sessions(ctx, "x", web.Query{})
	_, checks["Find context"] = s.Find(ctx, "x", sessionID)
	_, checks["Find session"] = s.Find(ctx, contextID, "x")
	checks["Save"] = s.Save(ctx, contextID, "x")
	checks["Unsave"] = s.Unsave(ctx, "x", sessionID)
	_, checks["Items"] = s.Items(ctx, "x")
	checks["Append"] = s.Append(ctx, "x", agent.Turn{})
	for name, err := range checks {
		if !errors.Is(err, chat.ErrValidation) {
			t.Errorf("%s = %v, want ErrValidation", name, err)
		}
	}
	sameOps(t, rec)
}

func TestService_SessionsReadsTheContextThenPagesNewestFirst(t *testing.T) {
	a, b := sessionID[:len(sessionID)-1]+"b", sessionID[:len(sessionID)-1]+"a"
	s, rec := service(t, contextRow(), sqltest.WithTotal(sessionRows(a, b), 2))
	got, paging, err := s.Sessions(t.Context(), contextID, web.Query{Page: 1, Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].ID != a || got[1].ID != b || paging.Total == nil || *paging.Total != 2 {
		t.Errorf("sessions = %+v, %+v, want both in the read's order", got, paging)
	}
	page := rec.Calls()[1]
	if !strings.Contains(page.SQL, "WHERE context_id = CAST($1 AS uuid)") || !strings.Contains(page.SQL, "ORDER BY q.id DESC") || page.Args[0] != contextID {
		t.Errorf("page read = %+v, want the context's sessions by id, newest first", page)
	}
}

func TestService_ASessionExpiresTheAgePastItsLastActivityUnlessItIsSaved(t *testing.T) {
	rows := sessionRows(sessionID, itemID)
	rows.Rows[1][3] = true
	s, _ := service(t, contextRow(), sqltest.WithTotal(rows, 2))
	got, _, err := s.Sessions(t.Context(), contextID, web.Query{Page: 1, Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if got[0].ExpiresAt == nil || !got[0].ExpiresAt.Equal(stamp.Add(policy.SessionAge)) {
		t.Errorf("expires_at = %v, want %v past the last activity", got[0].ExpiresAt, policy.SessionAge)
	}
	if got[1].ExpiresAt != nil {
		t.Errorf("expires_at of a saved session = %v, want none", got[1].ExpiresAt)
	}
}

func TestService_TheFirstMessagesBeginningNamesTheSession(t *testing.T) {
	long := strings.Repeat("é", 81)
	for _, c := range []struct{ name, text, want string }{
		{"a short message whole", "Where is the harbor?", "Where is the harbor?"},
		{"lines and runs of space as one line", "  Where\n\tis   it?\n", "Where is it?"},
		{"eighty characters whole", long[:160], long[:160]},
		{"more cut between characters", long, strings.Repeat("é", 79) + "…"},
		{"a cut after a space without it", strings.Repeat("a", 78) + " bcd", strings.Repeat("a", 78) + "…"},
	} {
		t.Run(c.name, func(t *testing.T) {
			s, rec := serviceWith(t, agentPolicy(t, 1, textReply(t, "never")), affected(1), affected(0), queuedRows(queued(queuedID, c.text)))
			if _, _, err := s.Begin(t.Context(), contextID, sessionID, chat.SendMessage{Text: c.text}); err != nil {
				t.Fatal(err)
			}
			if got := rec.Calls()[1].Args[0]; got != c.want {
				t.Errorf("name = %q, want %q", got, c.want)
			}
		})
	}
}

func TestService_RenameRefusals(t *testing.T) {
	s, rec := service(t)
	for name, in := range map[string]struct{ context, id, name string }{
		"a malformed context": {"harbor", sessionID, "Harbor"},
		"a malformed session": {contextID, "one", "Harbor"},
		"an empty name":       {contextID, sessionID, ""},
		"a name of spaces":    {contextID, sessionID, " \n\t\u00a0"},
		"a name too long":     {contextID, sessionID, strings.Repeat("é", 201)},
	} {
		if _, err := s.Rename(t.Context(), in.context, in.id, chat.RenameSession{Name: in.name}); !errors.Is(err, chat.ErrValidation) {
			t.Errorf("Rename with %s = %v, want ErrValidation", name, err)
		}
	}
	sameOps(t, rec)
}

func TestService_AllSessionsRefusesASortAndAFilter(t *testing.T) {
	s, rec := service(t)
	for name, q := range map[string]web.Query{
		"sort":   {Sort: []web.Sort{{Field: "id"}}},
		"filter": {Filters: []web.Filter{{Field: "saved"}}},
	} {
		if _, _, err := s.AllSessions(t.Context(), q); !errors.Is(err, chat.ErrValidation) {
			t.Errorf("AllSessions with a %s = %v, want ErrValidation", name, err)
		}
	}
	sameOps(t, rec)
}

func TestService_SessionsRefusals(t *testing.T) {
	s, _ := service(t, none())
	if _, _, err := s.Sessions(t.Context(), contextID, web.Query{}); !errors.Is(err, chat.ErrContextNotFound) {
		t.Errorf("Sessions of an unknown context = %v, want ErrContextNotFound", err)
	}
	s, rec := service(t)
	if _, _, err := s.Sessions(t.Context(), contextID, web.Query{Sort: []web.Sort{{Field: "id"}}}); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Sessions with a sort = %v, want ErrValidation", err)
	}
	sameOps(t, rec)
}

func TestService_FindReadsTheSessionItsTurnsAndItsQueueInOneTransaction(t *testing.T) {
	s, rec := service(t, sessionRows(sessionID), turnRows(
		`[{"type":"message","role":"user","content":[{"type":"input_text","text":"hi"}]}]`,
		`[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"hello"}]}]`,
	), queuedRows(queued(queuedID, "and then?")), pendingRows(asked), childList(finishedChild, runningChild))
	got, err := s.Find(t.Context(), contextID, sessionID)
	if err != nil {
		t.Fatal(err)
	}
	sameOps(t, rec, begin, q, q, q, q, q, commit)
	if !reflect.DeepEqual(got.Children, []chat.Child{finishedChild, runningChild}) {
		t.Errorf("children = %+v, want the session's children in start order", got.Children)
	}
	if read := rec.Calls()[5]; !strings.Contains(read.SQL, "ORDER BY id") || read.Args[0] != sessionID {
		t.Errorf("children read = %+v, want the session's children in start order", read)
	}
	if !reflect.DeepEqual(got.Pending, []chat.Interaction{asked}) {
		t.Errorf("pending = %+v, want the session's pending call", got.Pending)
	}
	if read := rec.Calls()[4]; !strings.Contains(read.SQL, "decision IS NULL") || read.Args[0] != sessionID {
		t.Errorf("pending read = %+v, want the session's undecided calls", read)
	}
	if !reflect.DeepEqual(got.Queued, []chat.QueuedMessage{queued(queuedID, "and then?")}) {
		t.Errorf("queued = %+v, want the session's queued message", got.Queued)
	}
	if read := rec.Calls()[3]; !strings.Contains(read.SQL, "ORDER BY q.seq") || !strings.Contains(read.SQL, "(q.holder IS NULL OR q.holder IS DISTINCT FROM s.lease_holder)") || read.Args[0] != sessionID {
		t.Errorf("queue read = %+v, want the session's waiting messages in arrival order, those its lease holder took left out", read)
	}
	if got.ID != sessionID || len(got.Turns) != 2 || got.Turns[0].Seq != 1 || got.Turns[1].Seq != 2 {
		t.Fatalf("transcript = %+v, want the session and its two turns", got)
	}
	want := chat.Items{protocol.Message{Role: protocol.RoleAssistant, Content: []protocol.ContentPart{protocol.OutputText{Text: "hello"}}}}
	if !reflect.DeepEqual(got.Turns[1].Items, want) {
		t.Errorf("second turn = %#v, want %#v", got.Turns[1].Items, want)
	}
	find := rec.Calls()[1]
	if find.Args[0] != sessionID || find.Args[1] != contextID {
		t.Errorf("session read = %+v, want it by id within the context", find)
	}
}

func TestService_FindOfAnUnknownSessionIsErrSessionNotFound(t *testing.T) {
	s, rec := service(t, none())
	if _, err := s.Find(t.Context(), contextID, sessionID); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Find = %v, want ErrSessionNotFound", err)
	}
	sameOps(t, rec, begin, q, rollback)
}

func TestService_FindOfASessionWithNoTurnsHasEmptyLists(t *testing.T) {
	s, _ := service(t, sessionRows(sessionID), turnRows(), queuedRows(), pendingRows(), childList())
	got, err := s.Find(t.Context(), contextID, sessionID)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"turns":[]`) || !strings.Contains(string(raw), `"queued":[]`) || !strings.Contains(string(raw), `"pending":[]`) || !strings.Contains(string(raw), `"children":[]`) {
		t.Errorf("transcript = %s, want empty turns, queued, pending, and children lists", raw)
	}
}

func TestService_SaveAndUnsaveSetTheFlag(t *testing.T) {
	s, rec := service(t, affected(1), affected(1))
	if err := s.Save(t.Context(), contextID, sessionID); err != nil {
		t.Fatal(err)
	}
	if err := s.Unsave(t.Context(), contextID, sessionID); err != nil {
		t.Fatal(err)
	}
	marks := callsTo(rec, "UPDATE chat_session SET saved")
	if len(marks) != 2 || marks[0].Args[0] != true || marks[1].Args[0] != false {
		t.Fatalf("marks = %+v, want saved then unsaved", marks)
	}
	if marks[0].Args[1] != sessionID || marks[0].Args[2] != contextID {
		t.Errorf("mark args = %v, want the session within its context", marks[0].Args)
	}
}

func TestService_SaveOfAnUnknownSessionIsErrSessionNotFound(t *testing.T) {
	s, _ := service(t, affected(0))
	if err := s.Save(t.Context(), contextID, sessionID); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Save = %v, want ErrSessionNotFound", err)
	}
}

func TestService_AppendTouchesTheSessionThenInsertsTheTurnsItemsInOneTransaction(t *testing.T) {
	s, rec := service(t, sessionRows(sessionID), affected(1), turnRows(), eventWritten())
	turn := agent.Turn{
		Input:       []protocol.Item{protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{protocol.InputText{Text: "find it"}}}},
		Output:      []protocol.Item{protocol.FunctionCall{CallID: "c1", Name: "search", Arguments: `{"query":"it"}`}},
		ToolOutputs: []protocol.FunctionCallOutput{{CallID: "c1", Output: "found"}},
		Model:       "model-a",
	}
	if err := s.Append(t.Context(), sessionID, turn); err != nil {
		t.Fatal(err)
	}
	sameOps(t, rec, begin, q, x, q, x, commit)
	calls := rec.Calls()
	if touch := calls[1]; !strings.HasPrefix(touch.SQL, "UPDATE chat_session SET active_at") || touch.Args[0] != sessionID {
		t.Errorf("touch = %+v, want the session's activity moved first", touch)
	}
	insert := calls[2]
	if !strings.HasPrefix(insert.SQL, "INSERT INTO chat_turn") || insert.Args[0] != sessionID {
		t.Fatalf("insert = %+v, want the turn under the session", insert)
	}
	if insert.Args[len(insert.Args)-1] != "model-a" {
		t.Errorf("insert model = %v, want the served model, the turn's reported one with no agent", insert.Args[len(insert.Args)-1])
	}
	var stored chat.Items
	if err := json.Unmarshal([]byte(insert.Args[1].(string)), &stored); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual([]protocol.Item(stored), turn.Items()) {
		t.Errorf("stored items = %#v, want the turn's items in session order", stored)
	}
}

func TestService_AppendToAnUnknownSessionIsErrSessionNotFoundAndWritesNothing(t *testing.T) {
	s, rec := service(t, sessionRows(), sessionRows())
	if err := s.Append(t.Context(), sessionID, agent.Turn{}); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Append = %v, want ErrSessionNotFound", err)
	}
	sameOps(t, rec, begin, q, q, rollback)
	outboxtest.NoneCommitted(t, rec)
}

func TestService_ItemsConcatenatesTheTurnsInOrder(t *testing.T) {
	s, rec := service(t, sessionRows(sessionID), turnRows(
		`[{"type":"message","role":"user","content":[{"type":"input_text","text":"one"}]}]`,
		`[{"type":"function_call","call_id":"c","name":"list"},{"type":"function_call_output","call_id":"c","output":"[]"}]`,
	))
	got, err := s.Items(t.Context(), sessionID)
	if err != nil {
		t.Fatal(err)
	}
	sameOps(t, rec, begin, q, q, commit)
	want := []protocol.Item{
		protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{protocol.InputText{Text: "one"}}},
		protocol.FunctionCall{CallID: "c", Name: "list"},
		protocol.FunctionCallOutput{CallID: "c", Output: "[]"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("items = %#v, want %#v", got, want)
	}
}

func TestService_ItemsOfAnUnknownSessionIsErrSessionNotFound(t *testing.T) {
	s, _ := service(t, none())
	if _, err := s.Items(t.Context(), sessionID); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Items = %v, want ErrSessionNotFound", err)
	}
}

func TestReclaimer_PassDeletesUpToTheBudgetOfIdleSessions(t *testing.T) {
	cases := []struct {
		name     string
		affected int64
		more     bool
	}{
		{"fewer than the budget", 2, false},
		{"the budget", 5, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, rec := service(t, affected(c.affected))
			more, err := s.Reclaimer().Pass(t.Context(), 5)
			if err != nil || more != c.more {
				t.Fatalf("Pass = %t, %v, want %t", more, err, c.more)
			}
			del := callsTo(rec, "DELETE FROM chat_session")
			if len(del) != 1 || !slices.Contains(del[0].Args, any(30*24*time.Hour)) || !slices.Contains(del[0].Args, any(5)) {
				t.Errorf("delete = %+v, want the age and the budget bound", del)
			}
		})
	}
}

func answerTurnRows(rows ...[]driver.Value) sqltest.Response {
	return sqltest.Response{Columns: []string{"seq", "items", "model"}, Rows: rows}
}

func storedTurn(seq int64, model driver.Value, items string) []driver.Value {
	return []driver.Value{seq, []byte(items), model}
}

func userTurn(text, answer string) string {
	return `[{"type":"message","role":"user","content":[{"type":"input_text","text":"` + text + `"}]},` +
		`{"type":"message","role":"assistant","content":[{"type":"output_text","text":"` + answer + `"}]}]`
}

func analysisRow(name string, size int) sqltest.Response {
	return sqltest.Response{
		Columns: []string{"id", "type", "name", "media_type", "sha256", "size", "route", "kind", "duration", "created_at"},
		Rows:    [][]driver.Value{{itemID, "analysis", name, "text/markdown; charset=utf-8", strings.Repeat("a", 64), int64(size), "text", nil, nil, stamp}},
	}
}

func availableBlob() sqltest.Response {
	return sqltest.Response{Columns: []string{"sha256", "size", "status"}, Rows: [][]driver.Value{{strings.Repeat("a", 64), int64(1), "available"}}}
}

func savedPolicy() chat.Options {
	opts := policy
	opts.Model, opts.Instructions = "agent", "Answer from the context."
	return opts
}

func TestService_SaveAnswerSavesTheTurnsTextWithItsOrigin(t *testing.T) {
	answer := "The harbor is north [h1], not [h9]."
	s, rec := serviceWith(t, savedPolicy(), sessionRows(sessionID), answerTurnRows(
		storedTurn(1, "model-a", priorSearch(t)),
		storedTurn(2, "model-a", `[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"`+answer+`"}]}]`),
	), contextRow(), availableBlob(), analysisRow("answer-2.md", len(answer)), affected(1), eventWritten(), affected(1), eventWritten())
	item, err := s.SaveAnswer(t.Context(), contextID, sessionID, chat.SaveAnswer{Seq: 2})
	if err != nil {
		t.Fatal(err)
	}
	if item.ID != itemID || item.Type != items.TypeAnalysis || item.Origin == nil {
		t.Fatalf("SaveAnswer = %+v, want the analysis with its origin", item)
	}
	sameOps(t, rec, begin, q, q, commit, q, begin, q, q, x, x, x, x, commit)
	read := callsTo(rec, "SELECT seq, items, model FROM chat_turn")
	if len(read) != 1 || read[0].Args[0] != sessionID || read[0].Args[1] != 2 {
		t.Errorf("turn read = %+v, want the session's turns through 2", read)
	}
	insert := callsTo(rec, "INSERT INTO item")
	if len(insert) != 1 || insert[0].Args[1] != "analysis" || insert[0].Args[2] != "answer-2.md" ||
		insert[0].Args[3] != "text/markdown; charset=utf-8" || insert[0].Args[5] != int64(len(answer)) {
		t.Errorf("item insert = %+v, want answer-2.md, markdown, the answer's size", insert)
	}
	origin := callsTo(rec, "INSERT INTO analysis")
	if len(origin) != 1 {
		t.Fatalf("origin inserts = %+v, want one", origin)
	}
	cited, err := json.Marshal([]items.Citation{{Handle: "h1", Occurrences: []items.Occurrence{{
		ItemID: occurrence.ItemID, Source: occurrence.Source,
		Chunk: items.ChunkKey{SourceTextSHA256: "ab", Chunker: 1, Index: 2},
		Span:  items.Span{Start: 3, End: 9},
	}}}})
	if err != nil {
		t.Fatal(err)
	}
	want := []any{contextID, sessionID, 2, "model-a", "Answer from the context.", `["harbor?"]`, nil, nil, string(cited), nil, nil, nil, nil, nil, nil}
	if !slices.Equal(origin[0].Args[1:], want) {
		t.Errorf("origin insert args = %v, want %v", origin[0].Args[1:], want)
	}
	if place := callsTo(rec, "INSERT INTO context_item"); len(place) != 1 {
		t.Errorf("reference inserts = %+v, want the answer placed in its explicit context", place)
	}
	if touches := callsTo(rec, "UPDATE chat_session"); len(touches) != 0 {
		t.Errorf("session writes = %+v, want none: saving changes neither activity nor the saved flag", touches)
	}
}

func TestService_SaveAnswerTakesTheMessagesSinceThePreviousAnswerEnded(t *testing.T) {
	cases := []struct {
		name  string
		turns [][]driver.Value
		want  string
	}{
		{"the first answer's", [][]driver.Value{
			storedTurn(1, "model-a", priorSearch(t)),
			storedTurn(2, "model-a", userTurn("and north?", "North [h1].")),
		}, `["harbor?","and north?"]`},
		{"a later answer's", [][]driver.Value{
			storedTurn(1, "model-a", userTurn("hello", "Hi.")),
			storedTurn(2, "model-a", priorSearch(t)),
			storedTurn(3, "model-a", userTurn("north?", "North [h1].")),
		}, `["harbor?","north?"]`},
		{"a resumed answer's", [][]driver.Value{
			storedTurn(1, "model-a", `[{"type":"message","role":"user","content":[{"type":"input_text","text":"fetch?"}]},{"type":"function_call","call_id":"c1","name":"fetch","arguments":"{}"}]`),
			storedTurn(2, nil, `[{"type":"function_call_output","call_id":"c1","output":"{}"}]`),
			storedTurn(3, "model-a", userTurn("and north?", "North.")),
		}, `["fetch?","and north?"]`},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			seq := len(c.turns)
			s, rec := serviceWith(t, savedPolicy(), sessionRows(sessionID), answerTurnRows(c.turns...),
				contextRow(), availableBlob(), analysisRow("n.md", 1), affected(1), eventWritten(), affected(1), eventWritten())
			if _, err := s.SaveAnswer(t.Context(), contextID, sessionID, chat.SaveAnswer{Seq: seq, Name: "n.md"}); err != nil {
				t.Fatal(err)
			}
			origin := callsTo(rec, "INSERT INTO analysis")
			if len(origin) != 1 || origin[0].Args[6] != c.want {
				t.Errorf("origin insert = %+v, want messages %s", origin, c.want)
			}
			if insert := callsTo(rec, "INSERT INTO item"); len(insert) != 1 || insert[0].Args[2] != "n.md" {
				t.Errorf("item insert = %+v, want the given name", insert)
			}
		})
	}
}

func TestService_SaveAnswerOfATurnWithNoRecordedModelTakesTheServedModel(t *testing.T) {
	s, rec := serviceWith(t, savedPolicy(), sessionRows(sessionID), answerTurnRows(storedTurn(1, nil, userTurn("hi", "Hello."))),
		contextRow(), availableBlob(), analysisRow("answer-1.md", 6), affected(1), eventWritten(), affected(1), eventWritten())
	if _, err := s.SaveAnswer(t.Context(), contextID, sessionID, chat.SaveAnswer{Seq: 1}); err != nil {
		t.Fatal(err)
	}
	if origin := callsTo(rec, "INSERT INTO analysis"); len(origin) != 1 || origin[0].Args[4] != "agent" {
		t.Errorf("origin insert = %+v, want the policy's model as the endpoint serves it", origin)
	}
}

func TestService_SaveAnswerRefusals(t *testing.T) {
	cases := []struct {
		name      string
		contextID string
		in        chat.SaveAnswer
		responses []sqltest.Response
		want      error
	}{
		{"a malformed context id", "x", chat.SaveAnswer{Seq: 1}, nil, chat.ErrValidation},
		{"a seq below 1", contextID, chat.SaveAnswer{Seq: 0}, nil, chat.ErrValidation},
		{"an unknown session", contextID, chat.SaveAnswer{Seq: 1}, []sqltest.Response{sessionRows()}, chat.ErrSessionNotFound},
		{"an unknown turn", contextID, chat.SaveAnswer{Seq: 3}, []sqltest.Response{sessionRows(sessionID), answerTurnRows(storedTurn(1, "m", userTurn("hi", "Hello.")))}, chat.ErrTurnNotFound},
		{"a session with no turns", contextID, chat.SaveAnswer{Seq: 1}, []sqltest.Response{sessionRows(sessionID), answerTurnRows()}, chat.ErrTurnNotFound},
		{"a turn with no answer text", contextID, chat.SaveAnswer{Seq: 1}, []sqltest.Response{sessionRows(sessionID), answerTurnRows(storedTurn(1, "m", priorSearch(t)))}, chat.ErrValidation},
		{"a context deleted before the save", contextID, chat.SaveAnswer{Seq: 1}, []sqltest.Response{sessionRows(sessionID), answerTurnRows(storedTurn(1, "m", userTurn("hi", "Hello."))), none()}, chat.ErrContextNotFound},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, rec := serviceWith(t, savedPolicy(), c.responses...)
			if _, err := s.SaveAnswer(t.Context(), c.contextID, sessionID, c.in); !errors.Is(err, c.want) {
				t.Errorf("SaveAnswer = %v, want %v", err, c.want)
			}
			if got := callsTo(rec, "INSERT"); len(got) != 0 {
				t.Errorf("inserts = %+v, want none", got)
			}
		})
	}
}
