package chat_test

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
)

func serve(h http.Handler, method, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
	return rec
}

func routes(t *testing.T, responses ...sqltest.Response) (http.Handler, *sqltest.Recorder) {
	t.Helper()
	return routesWith(t, chattest.Policy, responses...)
}

func routesWith(t *testing.T, opts chat.Options, responses ...sqltest.Response) (http.Handler, *sqltest.Recorder) {
	t.Helper()
	s, rec := chattest.ServiceWith(t, opts, responses...)
	var cfg web.Config
	if err := cfg.Finalize(""); err != nil {
		t.Fatal(err)
	}
	r := web.NewRouter()
	r.Mount(web.NewModule(chat.Routes(s, web.Limits{DefaultSize: 10, MaxSize: 100, Cursor: true}, cfg.EventStream(web.EventStreamOptions{}), "/api/items", slog.New(slog.DiscardHandler))))
	return r, rec
}

func TestRoutes_CreateAnswersCreatedWithTheSession(t *testing.T) {
	h, _ := routes(t, chattest.SessionRows(chattest.SessionID))
	res := serve(h, http.MethodPost, chattest.SessionsPath)
	if res.Code != http.StatusCreated {
		t.Fatalf("status = %d (body %s), want 201", res.Code, res.Body)
	}
	if loc := res.Header().Get("Location"); loc != chattest.SessionsPath+"/"+chattest.SessionID {
		t.Errorf("Location = %q, want %s/%s", loc, chattest.SessionsPath, chattest.SessionID)
	}
	var got chat.Session
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.ID != chattest.SessionID || got.ContextID != chattest.ContextID || got.Saved {
		t.Errorf("session = %+v, want the created one", got)
	}
}

func TestRoutes_ListAnswersAPageOfSessions(t *testing.T) {
	h, _ := routes(t, contextRow(), sqltest.WithTotal(chattest.SessionRows(chattest.SessionID), 1))
	res := serve(h, http.MethodGet, chattest.SessionsPath+"?size=5")
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got web.Page[chat.Session]
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Items) != 1 || got.Items[0].ID != chattest.SessionID || got.Total == nil || *got.Total != 1 || got.More {
		t.Errorf("page = %+v, want the one session", got)
	}
}

func TestRoutes_FindAnswersTheSessionWithItsTurns(t *testing.T) {
	h, _ := routes(t, chattest.SessionRows(chattest.SessionID), chattest.TurnRows(`[{"type":"function_call_output","call_id":"c","output":"x"}]`), chattest.QueuedRows(chattest.Queued(chattest.QueuedID, "next")), chattest.PendingRows(chattest.Asked))
	res := serve(h, http.MethodGet, chattest.SessionsPath+"/"+chattest.SessionID)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got map[string]json.RawMessage
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if string(got["id"]) != `"`+chattest.SessionID+`"` {
		t.Errorf("id = %s, want the session's", got["id"])
	}
	want := `[{"seq":1,"items":[{"type":"function_call_output","call_id":"c","output":"x"}],"created_at":"2026-11-28T12:00:00Z"}]`
	if string(got["turns"]) != want {
		t.Errorf("turns = %s, want %s", got["turns"], want)
	}
	wantQueued := `[{"id":"` + chattest.QueuedID + `","text":"next","interrupt":false,"queued_at":"2026-11-28T12:00:00Z"}]`
	if string(got["queued"]) != wantQueued {
		t.Errorf("queued = %s, want %s", got["queued"], wantQueued)
	}
	wantPending := `[{"id":"` + chattest.InteractionID + `","call_id":"c1","name":"read","arguments":"{\"item_id\":\"` + chattest.ItemID + `\"}"}]`
	if string(got["pending"]) != wantPending {
		t.Errorf("pending = %s, want %s", got["pending"], wantPending)
	}
}

func TestRoutes_SaveAndUnsaveAnswerNoContent(t *testing.T) {
	for _, method := range []string{http.MethodPut, http.MethodDelete} {
		t.Run(method, func(t *testing.T) {
			h, rec := routes(t, chattest.Affected(1))
			if res := serve(h, method, chattest.SessionsPath+"/"+chattest.SessionID+"/saved"); res.Code != http.StatusNoContent || res.Body.Len() != 0 {
				t.Errorf("status = %d (body %s), want 204 with no body", res.Code, res.Body)
			}
			marks := chattest.CallsTo(rec, "UPDATE chat_session SET saved")
			if len(marks) != 1 || marks[0].Args[0] != (method == http.MethodPut) {
				t.Errorf("marks = %+v, want saved %t", marks, method == http.MethodPut)
			}
		})
	}
}

func TestRoutes_Refusals(t *testing.T) {
	session := chattest.SessionsPath + "/" + chattest.SessionID
	cases := []struct {
		name      string
		method    string
		path      string
		responses []sqltest.Response
		status    int
		detail    string
	}{
		{"a create under a malformed context id", http.MethodPost, "/contexts/x/sessions", nil, http.StatusBadRequest, ""},
		{"a create under an unknown context", http.MethodPost, chattest.SessionsPath, []sqltest.Response{foreignKey("fk_chat_session_context")}, http.StatusNotFound, chat.ErrContextNotFound.Error()},
		{"a list of a malformed context id", http.MethodGet, "/contexts/x/sessions", nil, http.StatusBadRequest, ""},
		{"a list of an unknown context", http.MethodGet, chattest.SessionsPath, []sqltest.Response{none()}, http.StatusNotFound, chat.ErrContextNotFound.Error()},
		{"a list with a sort", http.MethodGet, chattest.SessionsPath + "?sort=id", nil, http.StatusBadRequest, ""},
		{"a list with a foreign cursor", http.MethodGet, chattest.SessionsPath + "?cursor=x", []sqltest.Response{contextRow()}, http.StatusBadRequest, ""},
		{"a read of a malformed session id", http.MethodGet, chattest.SessionsPath + "/x", nil, http.StatusBadRequest, ""},
		{"a read of an unknown session", http.MethodGet, session, []sqltest.Response{none()}, http.StatusNotFound, chat.ErrSessionNotFound.Error()},
		{"a save of a malformed context id", http.MethodPut, "/contexts/x/sessions/" + chattest.SessionID + "/saved", nil, http.StatusBadRequest, ""},
		{"a save of an unknown session", http.MethodPut, session + "/saved", []sqltest.Response{chattest.Affected(0)}, http.StatusNotFound, chat.ErrSessionNotFound.Error()},
		{"an unsave of an unknown session", http.MethodDelete, session + "/saved", []sqltest.Response{chattest.Affected(0)}, http.StatusNotFound, chat.ErrSessionNotFound.Error()},
		{"a save of an answer of a malformed session id", http.MethodPost, chattest.SessionsPath + "/x/analyses", nil, http.StatusBadRequest, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, _ := routes(t, c.responses...)
			res := serve(h, c.method, c.path)
			if res.Code != c.status || res.Header().Get("Content-Type") != "application/problem+json" {
				t.Fatalf("status = %d (%s), want a %d problem", res.Code, res.Header().Get("Content-Type"), c.status)
			}
			var p web.Problem
			if err := json.Unmarshal(res.Body.Bytes(), &p); err != nil {
				t.Fatal(err)
			}
			if c.detail != "" && p.Detail != c.detail {
				t.Errorf("detail = %q, want %q", p.Detail, c.detail)
			}
		})
	}
}

func serveJSON(h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	return rec
}

func TestRoutes_SaveAnswerAnswersCreatedWithTheItem(t *testing.T) {
	answer := "Hello [h1]."
	h, _ := routesWith(t, savedPolicy(), chattest.SessionRows(chattest.SessionID), answerTurnRows(storedTurn(1, "model-a", userTurn("hi", answer))),
		contextRow(), availableBlob(), analysisRow("answer-1.md", len(answer)), chattest.Affected(1), chattest.EventWritten(), chattest.Affected(1), chattest.EventWritten())
	res := serveJSON(h, http.MethodPost, chattest.SessionsPath+"/"+chattest.SessionID+"/analyses", `{"seq":1}`)
	if res.Code != http.StatusCreated {
		t.Fatalf("status = %d (body %s), want 201", res.Code, res.Body)
	}
	if loc := res.Header().Get("Location"); loc != "/api/items/"+chattest.ItemID {
		t.Errorf("Location = %q, want /api/items/%s", loc, chattest.ItemID)
	}
	var got items.Item
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.ID != chattest.ItemID || got.Type != items.TypeAnalysis || got.Origin == nil || got.Origin.SessionID != chattest.SessionID ||
		got.Origin.TurnSeq == nil || *got.Origin.TurnSeq != 1 || got.Origin.Model != "model-a" {
		t.Errorf("item = %s, want the analysis with its origin", res.Body)
	}
}

func TestRoutes_SaveAnswerRefusals(t *testing.T) {
	path := chattest.SessionsPath + "/" + chattest.SessionID + "/analyses"
	cases := []struct {
		name      string
		body      string
		responses []sqltest.Response
		status    int
		detail    string
	}{
		{"a malformed body", `{"seq":`, nil, http.StatusBadRequest, ""},
		{"a seq that is not a number", `{"seq":"one"}`, nil, http.StatusBadRequest, ""},
		{"no seq", `{}`, nil, http.StatusBadRequest, ""},
		{"an unknown session", `{"seq":1}`, []sqltest.Response{chattest.SessionRows()}, http.StatusNotFound, chat.ErrSessionNotFound.Error()},
		{"an unknown turn", `{"seq":2}`, []sqltest.Response{chattest.SessionRows(chattest.SessionID), answerTurnRows(storedTurn(1, "m", userTurn("hi", "Hello.")))}, http.StatusNotFound, chat.ErrTurnNotFound.Error()},
		{"a turn with no answer text", `{"seq":1}`, []sqltest.Response{chattest.SessionRows(chattest.SessionID), answerTurnRows(storedTurn(1, "m", priorSearch(t)))}, http.StatusBadRequest, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, _ := routesWith(t, savedPolicy(), c.responses...)
			res := serveJSON(h, http.MethodPost, path, c.body)
			if res.Code != c.status || res.Header().Get("Content-Type") != "application/problem+json" {
				t.Fatalf("status = %d (%s, %s), want a %d problem", res.Code, res.Header().Get("Content-Type"), res.Body, c.status)
			}
			var p web.Problem
			if err := json.Unmarshal(res.Body.Bytes(), &p); err != nil {
				t.Fatal(err)
			}
			if c.detail != "" && p.Detail != c.detail {
				t.Errorf("detail = %q, want %q", p.Detail, c.detail)
			}
		})
	}
}
