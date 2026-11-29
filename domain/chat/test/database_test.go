package chat_test

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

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
		Rows:    [][]driver.Value{{chattest.ContextID, contexts.Root, "c", "explicit", nil, chattest.Stamp}},
	}
}

func none() sqltest.Response { return sqltest.Response{Columns: []string{"id"}} }

func foreignKey(constraint string) sqltest.Response {
	return sqltest.Response{Err: &sqlate.ConstraintError{Constraint: constraint, Class: sqlate.ErrForeignKeyViolation, Err: errors.New("missing")}}
}

func TestService_CreateInsertsASessionUnderTheContext(t *testing.T) {
	s, rec := chattest.Service(t, chattest.SessionRows(chattest.SessionID))
	got, err := s.Create(t.Context(), chattest.ContextID)
	if err != nil {
		t.Fatal(err)
	}
	if got.ID != chattest.SessionID || got.ContextID != chattest.ContextID || got.Saved || !got.CreatedAt.Equal(chattest.Stamp) {
		t.Errorf("session = %+v, want the inserted one", got)
	}
	insert := chattest.CallsTo(rec, "INSERT INTO chat_session")
	if len(insert) != 1 || insert[0].Args[1] != chattest.ContextID {
		t.Fatalf("insert = %+v, want one under the context", insert)
	}
	if id, ok := insert[0].Args[0].(string); !ok || id == "" || id == chattest.ContextID {
		t.Errorf("minted id = %v, want a fresh UUID", insert[0].Args[0])
	}
}

func TestService_CreateUnderAnUnknownContextIsErrContextNotFound(t *testing.T) {
	s, _ := chattest.Service(t, foreignKey("fk_chat_session_context"))
	if _, err := s.Create(t.Context(), chattest.ContextID); !errors.Is(err, chat.ErrContextNotFound) {
		t.Errorf("Create = %v, want ErrContextNotFound", err)
	}
}

func TestService_RefusesAMalformedID(t *testing.T) {
	s, rec := chattest.Service(t)
	ctx := t.Context()
	checks := map[string]error{}
	_, checks["Create"] = s.Create(ctx, "x")
	_, _, checks["Sessions"] = s.Sessions(ctx, "x", web.Query{})
	_, checks["Find context"] = s.Find(ctx, "x", chattest.SessionID)
	_, checks["Find session"] = s.Find(ctx, chattest.ContextID, "x")
	checks["Save"] = s.Save(ctx, chattest.ContextID, "x")
	checks["Unsave"] = s.Unsave(ctx, "x", chattest.SessionID)
	_, checks["Items"] = s.Items(ctx, "x")
	checks["Append"] = s.Append(ctx, "x", agent.Turn{})
	for name, err := range checks {
		if !errors.Is(err, chat.ErrValidation) {
			t.Errorf("%s = %v, want ErrValidation", name, err)
		}
	}
	chattest.SameOps(t, rec)
}

func TestService_SessionsReadsTheContextThenPagesNewestFirst(t *testing.T) {
	a, b := chattest.SessionID[:len(chattest.SessionID)-1]+"b", chattest.SessionID[:len(chattest.SessionID)-1]+"a"
	s, rec := chattest.Service(t, contextRow(), sqltest.WithTotal(chattest.SessionRows(a, b), 2))
	got, paging, err := s.Sessions(t.Context(), chattest.ContextID, web.Query{Page: 1, Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].ID != a || got[1].ID != b || paging.Total == nil || *paging.Total != 2 {
		t.Errorf("sessions = %+v, %+v, want both in the read's order", got, paging)
	}
	page := rec.Calls()[1]
	if !strings.Contains(page.SQL, "WHERE context_id = CAST($1 AS uuid)") || !strings.Contains(page.SQL, "ORDER BY q.id DESC") || page.Args[0] != chattest.ContextID {
		t.Errorf("page read = %+v, want the context's sessions by id, newest first", page)
	}
}

func TestService_SessionsRefusals(t *testing.T) {
	s, _ := chattest.Service(t, none())
	if _, _, err := s.Sessions(t.Context(), chattest.ContextID, web.Query{}); !errors.Is(err, chat.ErrContextNotFound) {
		t.Errorf("Sessions of an unknown context = %v, want ErrContextNotFound", err)
	}
	s, rec := chattest.Service(t)
	if _, _, err := s.Sessions(t.Context(), chattest.ContextID, web.Query{Sort: []web.Sort{{Field: "id"}}}); !errors.Is(err, chat.ErrValidation) {
		t.Errorf("Sessions with a sort = %v, want ErrValidation", err)
	}
	chattest.SameOps(t, rec)
}

func TestService_FindReadsTheSessionItsTurnsAndItsQueueInOneTransaction(t *testing.T) {
	s, rec := chattest.Service(t, chattest.SessionRows(chattest.SessionID), chattest.TurnRows(
		`[{"type":"message","role":"user","content":[{"type":"input_text","text":"hi"}]}]`,
		`[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"hello"}]}]`,
	), chattest.QueuedRows(chattest.Queued(chattest.QueuedID, "and then?")), chattest.PendingRows(chattest.Asked))
	got, err := s.Find(t.Context(), chattest.ContextID, chattest.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	chattest.SameOps(t, rec, begin, q, q, q, q, commit)
	if !reflect.DeepEqual(got.Pending, []chat.Interaction{chattest.Asked}) {
		t.Errorf("pending = %+v, want the session's pending call", got.Pending)
	}
	if read := rec.Calls()[4]; !strings.Contains(read.SQL, "decision IS NULL") || read.Args[0] != chattest.SessionID {
		t.Errorf("pending read = %+v, want the session's undecided calls", read)
	}
	if !reflect.DeepEqual(got.Queued, []chat.QueuedMessage{chattest.Queued(chattest.QueuedID, "and then?")}) {
		t.Errorf("queued = %+v, want the session's queued message", got.Queued)
	}
	if read := rec.Calls()[3]; !strings.Contains(read.SQL, "ORDER BY q.seq") || !strings.Contains(read.SQL, "(q.holder IS NULL OR q.holder IS DISTINCT FROM s.lease_holder)") || read.Args[0] != chattest.SessionID {
		t.Errorf("queue read = %+v, want the session's waiting messages in arrival order, those its lease holder took left out", read)
	}
	if got.ID != chattest.SessionID || len(got.Turns) != 2 || got.Turns[0].Seq != 1 || got.Turns[1].Seq != 2 {
		t.Fatalf("transcript = %+v, want the session and its two turns", got)
	}
	want := chat.Items{protocol.Message{Role: protocol.RoleAssistant, Content: []protocol.ContentPart{protocol.OutputText{Text: "hello"}}}}
	if !reflect.DeepEqual(got.Turns[1].Items, want) {
		t.Errorf("second turn = %#v, want %#v", got.Turns[1].Items, want)
	}
	find := rec.Calls()[1]
	if find.Args[0] != chattest.SessionID || find.Args[1] != chattest.ContextID {
		t.Errorf("session read = %+v, want it by id within the context", find)
	}
}

func TestService_FindOfAnUnknownSessionIsErrSessionNotFound(t *testing.T) {
	s, rec := chattest.Service(t, none())
	if _, err := s.Find(t.Context(), chattest.ContextID, chattest.SessionID); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Find = %v, want ErrSessionNotFound", err)
	}
	chattest.SameOps(t, rec, begin, q, rollback)
}

func TestService_FindOfASessionWithNoTurnsHasEmptyLists(t *testing.T) {
	s, _ := chattest.Service(t, chattest.SessionRows(chattest.SessionID), chattest.TurnRows(), chattest.QueuedRows(), chattest.PendingRows())
	got, err := s.Find(t.Context(), chattest.ContextID, chattest.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"turns":[]`) || !strings.Contains(string(raw), `"queued":[]`) || !strings.Contains(string(raw), `"pending":[]`) {
		t.Errorf("transcript = %s, want empty turns, queued, and pending lists", raw)
	}
}

func TestService_SaveAndUnsaveSetTheFlag(t *testing.T) {
	s, rec := chattest.Service(t, chattest.Affected(1), chattest.Affected(1))
	if err := s.Save(t.Context(), chattest.ContextID, chattest.SessionID); err != nil {
		t.Fatal(err)
	}
	if err := s.Unsave(t.Context(), chattest.ContextID, chattest.SessionID); err != nil {
		t.Fatal(err)
	}
	marks := chattest.CallsTo(rec, "UPDATE chat_session SET saved")
	if len(marks) != 2 || marks[0].Args[0] != true || marks[1].Args[0] != false {
		t.Fatalf("marks = %+v, want saved then unsaved", marks)
	}
	if marks[0].Args[1] != chattest.SessionID || marks[0].Args[2] != chattest.ContextID {
		t.Errorf("mark args = %v, want the session within its context", marks[0].Args)
	}
}

func TestService_SaveOfAnUnknownSessionIsErrSessionNotFound(t *testing.T) {
	s, _ := chattest.Service(t, chattest.Affected(0))
	if err := s.Save(t.Context(), chattest.ContextID, chattest.SessionID); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Save = %v, want ErrSessionNotFound", err)
	}
}

func TestService_AppendTouchesTheSessionThenInsertsTheTurnsItemsInOneTransaction(t *testing.T) {
	s, rec := chattest.Service(t, chattest.SessionRows(chattest.SessionID), chattest.Affected(1), chattest.TurnRows(), chattest.EventWritten())
	turn := agent.Turn{
		Input:       []protocol.Item{protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{protocol.InputText{Text: "find it"}}}},
		Output:      []protocol.Item{protocol.FunctionCall{CallID: "c1", Name: "search", Arguments: `{"query":"it"}`}},
		ToolOutputs: []protocol.FunctionCallOutput{{CallID: "c1", Output: "found"}},
		Model:       "model-a",
	}
	if err := s.Append(t.Context(), chattest.SessionID, turn); err != nil {
		t.Fatal(err)
	}
	chattest.SameOps(t, rec, begin, q, x, q, x, commit)
	calls := rec.Calls()
	if touch := calls[1]; !strings.HasPrefix(touch.SQL, "UPDATE chat_session SET active_at") || touch.Args[0] != chattest.SessionID {
		t.Errorf("touch = %+v, want the session's activity moved first", touch)
	}
	insert := calls[2]
	if !strings.HasPrefix(insert.SQL, "INSERT INTO chat_turn") || insert.Args[0] != chattest.SessionID {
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
	s, rec := chattest.Service(t, chattest.SessionRows(), chattest.SessionRows())
	if err := s.Append(t.Context(), chattest.SessionID, agent.Turn{}); !errors.Is(err, chat.ErrSessionNotFound) {
		t.Errorf("Append = %v, want ErrSessionNotFound", err)
	}
	chattest.SameOps(t, rec, begin, q, q, rollback)
	outboxtest.NoneCommitted(t, rec)
}

func TestService_ItemsConcatenatesTheTurnsInOrder(t *testing.T) {
	s, rec := chattest.Service(t, chattest.SessionRows(chattest.SessionID), chattest.TurnRows(
		`[{"type":"message","role":"user","content":[{"type":"input_text","text":"one"}]}]`,
		`[{"type":"function_call","call_id":"c","name":"list"},{"type":"function_call_output","call_id":"c","output":"[]"}]`,
	))
	got, err := s.Items(t.Context(), chattest.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	chattest.SameOps(t, rec, begin, q, q, commit)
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
	s, _ := chattest.Service(t, none())
	if _, err := s.Items(t.Context(), chattest.SessionID); !errors.Is(err, chat.ErrSessionNotFound) {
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
			s, rec := chattest.Service(t, chattest.Affected(c.affected))
			more, err := s.Reclaimer(30*24*time.Hour).Pass(t.Context(), 5)
			if err != nil || more != c.more {
				t.Fatalf("Pass = %t, %v, want %t", more, err, c.more)
			}
			del := chattest.CallsTo(rec, "DELETE FROM chat_session")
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
		Rows:    [][]driver.Value{{chattest.ItemID, "analysis", name, "text/markdown; charset=utf-8", strings.Repeat("a", 64), int64(size), "text", nil, nil, chattest.Stamp}},
	}
}

func availableBlob() sqltest.Response {
	return sqltest.Response{Columns: []string{"sha256", "size", "status"}, Rows: [][]driver.Value{{strings.Repeat("a", 64), int64(1), "available"}}}
}

func savedPolicy() chat.Options {
	opts := chattest.Policy
	opts.Model, opts.Instructions = "agent", "Answer from the context."
	return opts
}

func TestService_SaveAnswerSavesTheTurnsTextWithItsOrigin(t *testing.T) {
	answer := "The harbor is north [h1], not [h9]."
	s, rec := chattest.ServiceWith(t, savedPolicy(), chattest.SessionRows(chattest.SessionID), answerTurnRows(
		storedTurn(1, "model-a", priorSearch(t)),
		storedTurn(2, "model-a", `[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"`+answer+`"}]}]`),
	), contextRow(), availableBlob(), analysisRow("answer-2.md", len(answer)), chattest.Affected(1), chattest.EventWritten(), chattest.Affected(1), chattest.EventWritten())
	item, err := s.SaveAnswer(t.Context(), chattest.ContextID, chattest.SessionID, chat.SaveAnswer{Seq: 2})
	if err != nil {
		t.Fatal(err)
	}
	if item.ID != chattest.ItemID || item.Type != items.TypeAnalysis || item.Origin == nil {
		t.Fatalf("SaveAnswer = %+v, want the analysis with its origin", item)
	}
	chattest.SameOps(t, rec, begin, q, q, commit, q, begin, q, q, x, x, x, x, commit)
	read := chattest.CallsTo(rec, "SELECT seq, items, model FROM chat_turn")
	if len(read) != 1 || read[0].Args[0] != chattest.SessionID || read[0].Args[1] != 2 {
		t.Errorf("turn read = %+v, want the session's turns through 2", read)
	}
	insert := chattest.CallsTo(rec, "INSERT INTO item")
	if len(insert) != 1 || insert[0].Args[1] != "analysis" || insert[0].Args[2] != "answer-2.md" ||
		insert[0].Args[3] != "text/markdown; charset=utf-8" || insert[0].Args[5] != int64(len(answer)) {
		t.Errorf("item insert = %+v, want answer-2.md, markdown, the answer's size", insert)
	}
	origin := chattest.CallsTo(rec, "INSERT INTO analysis")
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
	want := []any{chattest.ContextID, chattest.SessionID, 2, "model-a", "Answer from the context.", `["harbor?"]`, nil, nil, string(cited), nil, nil, nil, nil}
	if !slices.Equal(origin[0].Args[1:], want) {
		t.Errorf("origin insert args = %v, want %v", origin[0].Args[1:], want)
	}
	if place := chattest.CallsTo(rec, "INSERT INTO context_item"); len(place) != 1 {
		t.Errorf("reference inserts = %+v, want the answer placed in its explicit context", place)
	}
	if touches := chattest.CallsTo(rec, "UPDATE chat_session"); len(touches) != 0 {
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
			s, rec := chattest.ServiceWith(t, savedPolicy(), chattest.SessionRows(chattest.SessionID), answerTurnRows(c.turns...),
				contextRow(), availableBlob(), analysisRow("n.md", 1), chattest.Affected(1), chattest.EventWritten(), chattest.Affected(1), chattest.EventWritten())
			if _, err := s.SaveAnswer(t.Context(), chattest.ContextID, chattest.SessionID, chat.SaveAnswer{Seq: seq, Name: "n.md"}); err != nil {
				t.Fatal(err)
			}
			origin := chattest.CallsTo(rec, "INSERT INTO analysis")
			if len(origin) != 1 || origin[0].Args[6] != c.want {
				t.Errorf("origin insert = %+v, want messages %s", origin, c.want)
			}
			if insert := chattest.CallsTo(rec, "INSERT INTO item"); len(insert) != 1 || insert[0].Args[2] != "n.md" {
				t.Errorf("item insert = %+v, want the given name", insert)
			}
		})
	}
}

func TestService_SaveAnswerOfATurnWithNoRecordedModelTakesTheServedModel(t *testing.T) {
	s, rec := chattest.ServiceWith(t, savedPolicy(), chattest.SessionRows(chattest.SessionID), answerTurnRows(storedTurn(1, nil, userTurn("hi", "Hello."))),
		contextRow(), availableBlob(), analysisRow("answer-1.md", 6), chattest.Affected(1), chattest.EventWritten(), chattest.Affected(1), chattest.EventWritten())
	if _, err := s.SaveAnswer(t.Context(), chattest.ContextID, chattest.SessionID, chat.SaveAnswer{Seq: 1}); err != nil {
		t.Fatal(err)
	}
	if origin := chattest.CallsTo(rec, "INSERT INTO analysis"); len(origin) != 1 || origin[0].Args[4] != "agent" {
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
		{"a seq below 1", chattest.ContextID, chat.SaveAnswer{Seq: 0}, nil, chat.ErrValidation},
		{"an unknown session", chattest.ContextID, chat.SaveAnswer{Seq: 1}, []sqltest.Response{chattest.SessionRows()}, chat.ErrSessionNotFound},
		{"an unknown turn", chattest.ContextID, chat.SaveAnswer{Seq: 3}, []sqltest.Response{chattest.SessionRows(chattest.SessionID), answerTurnRows(storedTurn(1, "m", userTurn("hi", "Hello.")))}, chat.ErrTurnNotFound},
		{"a session with no turns", chattest.ContextID, chat.SaveAnswer{Seq: 1}, []sqltest.Response{chattest.SessionRows(chattest.SessionID), answerTurnRows()}, chat.ErrTurnNotFound},
		{"a turn with no answer text", chattest.ContextID, chat.SaveAnswer{Seq: 1}, []sqltest.Response{chattest.SessionRows(chattest.SessionID), answerTurnRows(storedTurn(1, "m", priorSearch(t)))}, chat.ErrValidation},
		{"a context deleted before the save", chattest.ContextID, chat.SaveAnswer{Seq: 1}, []sqltest.Response{chattest.SessionRows(chattest.SessionID), answerTurnRows(storedTurn(1, "m", userTurn("hi", "Hello."))), none()}, chat.ErrContextNotFound},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, rec := chattest.ServiceWith(t, savedPolicy(), c.responses...)
			if _, err := s.SaveAnswer(t.Context(), c.contextID, chattest.SessionID, c.in); !errors.Is(err, c.want) {
				t.Errorf("SaveAnswer = %v, want %v", err, c.want)
			}
			if got := chattest.CallsTo(rec, "INSERT"); len(got) != 0 {
				t.Errorf("inserts = %+v, want none", got)
			}
		})
	}
}
