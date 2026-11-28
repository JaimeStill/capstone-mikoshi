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
	begin    = sqltest.OpBegin
	q        = sqltest.OpQuery
	x        = sqltest.OpExec
	commit   = sqltest.OpCommit
	rollback = sqltest.OpRollback

	contextID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c1"
	sessionID = "0190a5d1-7a2b-7c3d-8e4f-0000000000a1"
)

var _ agent.Store = (*chat.Service)(nil)

var stamp = time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)

var policy = chat.Options{ReadTextCap: 1 << 10, EventTextCap: 1 << 10, Reads: web.Limits{DefaultSize: 2, MaxSize: 3}}

func service(t *testing.T, responses ...sqltest.Response) (*chat.Service, *sqltest.Recorder) {
	t.Helper()
	return serviceWith(t, policy, responses...)
}

func serviceWith(t *testing.T, opts chat.Options, responses ...sqltest.Response) (*chat.Service, *sqltest.Recorder) {
	t.Helper()
	pool, rec := sqltest.Open(t, responses...)
	db := data.New(sqlate.Wrap(pool, sqltest.ReturningDialect{}), query.MustCatalog(query.Patterns()))
	tree := contexts.New(db, items.FilterFields(db), nil)
	scope := items.New(db, nil, tree, nil)
	finder := search.New(db, scope, nil, slog.New(slog.DiscardHandler), search.Options{RRFK: 60, Candidates: 10, DefaultSize: 2, MaxSize: 3})
	return chat.New(db, tree, scope, finder, recorder(t), opts), rec
}

func recorder(t *testing.T) *chat.Recorder {
	t.Helper()
	ob, err := outbox.New(msgpg.Outbox())
	if err != nil {
		t.Fatal(err)
	}
	return outboxtest.Stamped(ob.Sink())
}

func eventWritten() sqltest.Response { return sqltest.Response{Affected: 1} }

var sessionColumns = []string{"id", "context_id", "saved", "created_at", "active_at"}

func sessionRows(ids ...string) sqltest.Response {
	r := sqltest.Response{Columns: sessionColumns}
	for _, id := range ids {
		r.Rows = append(r.Rows, []driver.Value{id, contextID, false, stamp, stamp})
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

func contextRow() sqltest.Response {
	return sqltest.Response{
		Columns: []string{"id", "parent_id", "name", "kind", "filter", "created_at"},
		Rows:    [][]driver.Value{{contextID, contexts.Root, "c", "explicit", nil, stamp}},
	}
}

func none() sqltest.Response { return sqltest.Response{Columns: []string{"id"}} }

func affected(n int64) sqltest.Response { return sqltest.Response{Affected: n} }

func foreignKey(constraint string) sqltest.Response {
	return sqltest.Response{Err: &sqlate.ConstraintError{Constraint: constraint, Class: sqlate.ErrForeignKeyViolation, Err: errors.New("missing")}}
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

func TestService_CreateInsertsASessionUnderTheContext(t *testing.T) {
	s, rec := service(t, sessionRows(sessionID))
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
	), queuedRows(queued(queuedID, "and then?")))
	got, err := s.Find(t.Context(), contextID, sessionID)
	if err != nil {
		t.Fatal(err)
	}
	sameOps(t, rec, begin, q, q, q, commit)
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
	s, _ := service(t, sessionRows(sessionID), turnRows(), queuedRows())
	got, err := s.Find(t.Context(), contextID, sessionID)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"turns":[]`) || !strings.Contains(string(raw), `"queued":[]`) {
		t.Errorf("transcript = %s, want empty turns and queued lists", raw)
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
	var stored chat.Items
	if err := json.Unmarshal([]byte(insert.Args[len(insert.Args)-1].(string)), &stored); err != nil {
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
			more, err := s.Reclaimer(30*24*time.Hour).Pass(t.Context(), 5)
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
