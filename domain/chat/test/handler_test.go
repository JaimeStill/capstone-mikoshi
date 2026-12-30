package chat_test

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
)

const sessionsPath = "/contexts/" + contextID + "/sessions"

func serve(h http.Handler, method, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
	return rec
}

func routes(t *testing.T, responses ...sqltest.Response) (http.Handler, *sqltest.Recorder) {
	t.Helper()
	return routesWith(t, policy, responses...)
}

func routesWith(t *testing.T, opts chat.Options, responses ...sqltest.Response) (http.Handler, *sqltest.Recorder) {
	t.Helper()
	s, rec := serviceWith(t, opts, responses...)
	var cfg web.Config
	if err := cfg.Finalize(""); err != nil {
		t.Fatal(err)
	}
	r := web.NewRouter()
	r.Mount(web.NewModule(chat.Routes(s, web.Limits{DefaultSize: 10, MaxSize: 100, Cursor: true}, cfg.EventStream(web.EventStreamOptions{}), "/api/items", slog.New(slog.DiscardHandler))))
	return r, rec
}

func TestRoutes_CreateAnswersCreatedWithTheSession(t *testing.T) {
	h, _ := routes(t, sessionRows(sessionID), eventWritten())
	res := serve(h, http.MethodPost, sessionsPath)
	if res.Code != http.StatusCreated {
		t.Fatalf("status = %d (body %s), want 201", res.Code, res.Body)
	}
	if loc := res.Header().Get("Location"); loc != sessionsPath+"/"+sessionID {
		t.Errorf("Location = %q, want %s/%s", loc, sessionsPath, sessionID)
	}
	var got chat.Session
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.ID != sessionID || got.ContextID != contextID || got.Saved {
		t.Errorf("session = %+v, want the created one", got)
	}
}

func TestRoutes_ListAnswersAPageOfSessions(t *testing.T) {
	h, _ := routes(t, contextRow(), sqltest.WithTotal(sessionRows(sessionID), 1))
	res := serve(h, http.MethodGet, sessionsPath+"?size=5")
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got web.Page[chat.Session]
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Items) != 1 || got.Items[0].ID != sessionID || got.Total == nil || *got.Total != 1 || got.More {
		t.Errorf("page = %+v, want the one session", got)
	}
}

func TestRoutes_FindAnswersTheSessionWithItsTurns(t *testing.T) {
	h, _ := routes(t, sessionRows(sessionID), turnRows(`[{"type":"function_call_output","call_id":"c","output":"x"}]`), queuedRows(queued(queuedID, "next")), besideAChilds(asked), childList(finishedChild, runningChild))
	res := serve(h, http.MethodGet, sessionsPath+"/"+sessionID)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got map[string]json.RawMessage
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if string(got["id"]) != `"`+sessionID+`"` {
		t.Errorf("id = %s, want the session's", got["id"])
	}
	want := `[{"seq":1,"items":[{"type":"function_call_output","call_id":"c","output":"x"}],"created_at":"2026-11-28T12:00:00Z","citations":[]}]`
	if string(got["turns"]) != want {
		t.Errorf("turns = %s, want %s", got["turns"], want)
	}
	wantQueued := `[{"id":"` + queuedID + `","text":"next","interrupt":false,"queued_at":"2026-11-28T12:00:00Z"}]`
	if string(got["queued"]) != wantQueued {
		t.Errorf("queued = %s, want %s", got["queued"], wantQueued)
	}
	wantPending := `[{"id":"` + interactionID + `","call_id":"c1","agent":null,"name":"read","arguments":"{\"item_id\":\"` + itemID + `\"}"},` +
		`{"id":"` + childAskID + `","call_id":"c1/k1","agent":"` + childID + `","name":"read","arguments":"{\"item_id\":\"` + itemID + `\"}"}]`
	if string(got["pending"]) != wantPending {
		t.Errorf("pending = %s, want %s", got["pending"], wantPending)
	}
	wantChildren := `[{"id":"` + childID + `","call_id":"c1","turn":1,"target":"` + targetID + `","name":"harbor.md","status":"finished","item_id":"` + itemID + `",` +
		`"started_at":"2026-11-28T12:00:00Z","ended_at":"2026-11-28T12:00:00Z"},` +
		`{"id":"` + childB + `","call_id":"c2","turn":1,"target":"` + targetID + `","name":"meadow.md","status":"running","item_id":null,` +
		`"started_at":"2026-11-28T12:00:00Z","ended_at":null}]`
	if string(got["children"]) != wantChildren {
		t.Errorf("children = %s, want %s", got["children"], wantChildren)
	}
}

func TestRoutes_FindResolvesEachTurnsCitationsAsTurnCommittedDoes(t *testing.T) {
	h, _ := routes(t, sessionRows(sessionID),
		turnRows(priorSearch(t), userTurn("where?", "North [h1] [h9], again [h1]."), userTurn("and?", "Still north [h1].")),
		queuedRows(), pendingRows(), childList())
	res := serve(h, http.MethodGet, sessionsPath+"/"+sessionID)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got struct {
		Turns []map[string]json.RawMessage `json:"turns"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Turns) != 3 {
		t.Fatalf("turns = %d, want 3", len(got.Turns))
	}
	cited, err := json.Marshal([]chat.Citation{{Handle: "h1", Occurrences: []search.Occurrence{occurrence}}})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{`[]`, string(cited), string(cited)}
	for i, w := range want {
		if string(got.Turns[i]["citations"]) != w {
			t.Errorf("turn %d citations = %s, want %s", i+1, got.Turns[i]["citations"], w)
		}
	}
}

func userMessage(t *testing.T, text string) string {
	t.Helper()
	quoted, err := json.Marshal(text)
	if err != nil {
		t.Fatal(err)
	}
	return `{"type":"message","role":"user","content":[{"type":"input_text","text":` + string(quoted) + `}]}`
}

func TestRoutes_FindReadsADeliveredResultAsASubAgentResultAndARedirectedMessageAsThePersons(t *testing.T) {
	const otherID = "0190a5d1-7a2b-7c3d-8e4f-0000000000f9"
	finished := `{"subagent_id":"` + childID + `","target":"` + targetID + `","name":"harbor.md","status":"finished","item_id":"` + itemID + `","content":"North."}`
	stopped := `{"subagent_id":"` + childB + `","target":"` + targetID + `","name":"meadow.md","status":"stopped","error":"the sub-agent was stopped"}`
	redirect := "(service) This message was sent to sub-agent " + childID + ", which is finished:\n\nand the meadow?"
	cases := []struct {
		name, stored, want string
	}{
		{
			"a finished child's result",
			userMessage(t, finished),
			`{"type":"subagent_result","subagent_id":"` + childID + `","target":"` + targetID + `","name":"harbor.md","status":"finished","item_id":"` + itemID + `","content":"North."}`,
		},
		{
			"a stopped child's result",
			userMessage(t, stopped),
			`{"type":"subagent_result","subagent_id":"` + childB + `","target":"` + targetID + `","name":"meadow.md","status":"stopped","error":"the sub-agent was stopped"}`,
		},
		{
			"a result naming no child of the session",
			userMessage(t, strings.Replace(finished, childID, otherID, 1)),
			userMessage(t, strings.Replace(finished, childID, otherID, 1)),
		},
		{
			"malformed JSON naming a child",
			userMessage(t, finished[:len(finished)-1]),
			userMessage(t, finished[:len(finished)-1]),
		},
		{
			"JSON naming a child with a member a result does not have",
			userMessage(t, strings.Replace(finished, `"content"`, `"note":"x","content"`, 1)),
			userMessage(t, strings.Replace(finished, `"content"`, `"note":"x","content"`, 1)),
		},
		{
			"a message redirected from a child",
			userMessage(t, redirect),
			`{"type":"message","role":"user","content":[{"type":"input_text","text":"and the meadow?"}],"to":"` + childID + `"}`,
		},
		{
			"a redirect note naming no child of the session",
			userMessage(t, strings.Replace(redirect, childID, otherID, 1)),
			userMessage(t, strings.Replace(redirect, childID, otherID, 1)),
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, _ := routes(t, sessionRows(sessionID), turnRows("["+tc.stored+"]"), queuedRows(), pendingRows(), childList(finishedChild, runningChild))
			res := serve(h, http.MethodGet, sessionsPath+"/"+sessionID)
			if res.Code != http.StatusOK {
				t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
			}
			var got struct {
				Turns []struct {
					Items json.RawMessage `json:"items"`
				} `json:"turns"`
			}
			if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if len(got.Turns) != 1 || string(got.Turns[0].Items) != "["+tc.want+"]" {
				t.Errorf("turns = %s, want one turn holding %s", res.Body, tc.want)
			}
		})
	}
}

func TestRoutes_TheReadsSubAgentResultAndRedirectedMessageDecodeAsTheirItems(t *testing.T) {
	result := `{"subagent_id":"` + childID + `","target":"` + targetID + `","name":"harbor.md","status":"finished","item_id":"` + itemID + `","content":"North."}`
	redirect := "(service) This message was sent to sub-agent " + childID + ", which is finished:\n\nand the meadow?"
	h, _ := routes(t, sessionRows(sessionID), turnRows("["+userMessage(t, result)+","+userMessage(t, redirect)+"]"), queuedRows(), pendingRows(), childList(finishedChild))
	res := serve(h, http.MethodGet, sessionsPath+"/"+sessionID)
	var got chat.Transcript
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode %s: %v", res.Body, err)
	}
	if len(got.Turns) != 1 || len(got.Turns[0].Items) != 2 {
		t.Fatalf("turns = %+v, want one turn of two items", got.Turns)
	}
	r, ok := got.Turns[0].Items[0].(chat.SubagentResult)
	if !ok || r.SubagentID != childID || r.Target != targetID || r.Name != "harbor.md" || r.Status != chat.ChildFinished || r.ItemID != itemID || r.Content != "North." || r.Error != "" {
		t.Errorf("first item = %#v, want the harbor's result", got.Turns[0].Items[0])
	}
	m, ok := got.Turns[0].Items[1].(chat.RedirectedMessage)
	if !ok || m.To != childID || len(m.Content) != 1 || !reflect.DeepEqual(m.Content[0], protocol.InputText{Text: "and the meadow?"}) {
		t.Errorf("second item = %#v, want the person's text to the harbor's sub-agent", got.Turns[0].Items[1])
	}
}

func TestRoutes_FindChildAnswersTheSubAgentWithItsTurnsAndTheirCitations(t *testing.T) {
	h, rec := routes(t, sessionRows(sessionID), childList(finishedChild),
		turnRows(priorSearch(t), userTurn("summarize", "North [h1].")))
	res := serve(h, http.MethodGet, sessionsPath+"/"+sessionID+"/children/"+childID)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	sameOps(t, rec, begin, q, q, q, commit)
	calls := rec.Calls()
	if find := calls[1]; find.Args[0] != sessionID || find.Args[1] != contextID {
		t.Errorf("parent read = %+v, want the session by id within the context", find)
	}
	if child := calls[2]; !strings.Contains(child.SQL, "parent_session_id") || child.Args[0] != childID || child.Args[1] != sessionID {
		t.Errorf("child read = %+v, want the child by id under the session", child)
	}
	if turns := calls[3]; turns.Args[0] != childID {
		t.Errorf("turns read = %+v, want the child's turns", turns)
	}
	var got chat.ChildTranscript
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got.Child, finishedChild) {
		t.Errorf("child = %+v, want %+v", got.Child, finishedChild)
	}
	if len(got.Turns) != 2 || got.Turns[0].Seq != 1 || got.Turns[1].Seq != 2 {
		t.Fatalf("turns = %+v, want the child's two turns", got.Turns)
	}
	want := []chat.Citation{{Handle: "h1", Occurrences: []search.Occurrence{occurrence}}}
	if got.Turns[0].Citations == nil || len(got.Turns[0].Citations) != 0 || !reflect.DeepEqual(got.Turns[1].Citations, want) {
		t.Errorf("citations = %+v, %+v, want none, then %+v", got.Turns[0].Citations, got.Turns[1].Citations, want)
	}
}

func TestRoutes_FindChildOfAChildWithNoTurnsHasAnEmptyList(t *testing.T) {
	h, _ := routes(t, sessionRows(sessionID), childList(runningChild), turnRows())
	res := serve(h, http.MethodGet, sessionsPath+"/"+sessionID+"/children/"+childB)
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"turns":[]`) || !strings.Contains(res.Body.String(), `"status":"running"`) {
		t.Errorf("status = %d (body %s), want 200 with the running child and no turns", res.Code, res.Body)
	}
}

func TestRoutes_SaveAndUnsaveAnswerNoContent(t *testing.T) {
	for _, method := range []string{http.MethodPut, http.MethodDelete} {
		t.Run(method, func(t *testing.T) {
			h, rec := routes(t, affected(1))
			if res := serve(h, method, sessionsPath+"/"+sessionID+"/saved"); res.Code != http.StatusNoContent || res.Body.Len() != 0 {
				t.Errorf("status = %d (body %s), want 204 with no body", res.Code, res.Body)
			}
			marks := callsTo(rec, "UPDATE chat_session SET saved")
			if len(marks) != 1 || marks[0].Args[0] != (method == http.MethodPut) {
				t.Errorf("marks = %+v, want saved %t", marks, method == http.MethodPut)
			}
		})
	}
}

func TestRoutes_Refusals(t *testing.T) {
	session := sessionsPath + "/" + sessionID
	cases := []struct {
		name      string
		method    string
		path      string
		responses []sqltest.Response
		status    int
		detail    string
	}{
		{"a create under a malformed context id", http.MethodPost, "/contexts/x/sessions", nil, http.StatusBadRequest, ""},
		{"a create under an unknown context", http.MethodPost, sessionsPath, []sqltest.Response{foreignKey("fk_chat_session_context")}, http.StatusNotFound, chat.ErrContextNotFound.Error()},
		{"a list of a malformed context id", http.MethodGet, "/contexts/x/sessions", nil, http.StatusBadRequest, ""},
		{"a list of an unknown context", http.MethodGet, sessionsPath, []sqltest.Response{none()}, http.StatusNotFound, chat.ErrContextNotFound.Error()},
		{"a list with a sort", http.MethodGet, sessionsPath + "?sort=id", nil, http.StatusBadRequest, ""},
		{"a list with a foreign cursor", http.MethodGet, sessionsPath + "?cursor=x", []sqltest.Response{contextRow()}, http.StatusBadRequest, ""},
		{"a read of a malformed session id", http.MethodGet, sessionsPath + "/x", nil, http.StatusBadRequest, ""},
		{"a read of an unknown session", http.MethodGet, session, []sqltest.Response{none()}, http.StatusNotFound, chat.ErrSessionNotFound.Error()},
		{"a save of a malformed context id", http.MethodPut, "/contexts/x/sessions/" + sessionID + "/saved", nil, http.StatusBadRequest, ""},
		{"a save of an unknown session", http.MethodPut, session + "/saved", []sqltest.Response{affected(0)}, http.StatusNotFound, chat.ErrSessionNotFound.Error()},
		{"an unsave of an unknown session", http.MethodDelete, session + "/saved", []sqltest.Response{affected(0)}, http.StatusNotFound, chat.ErrSessionNotFound.Error()},
		{"a save of an answer of a malformed session id", http.MethodPost, sessionsPath + "/x/analyses", nil, http.StatusBadRequest, ""},
		{"a child read of a malformed child id", http.MethodGet, session + "/children/x", nil, http.StatusBadRequest, ""},
		{"a child read of a malformed session id", http.MethodGet, sessionsPath + "/x/children/" + childID, nil, http.StatusBadRequest, ""},
		{"a child read under an unknown session or one of another context", http.MethodGet, session + "/children/" + childID, []sqltest.Response{sessionRows()}, http.StatusNotFound, chat.ErrSessionNotFound.Error()},
		{"a child read of an id that is no child of the session", http.MethodGet, session + "/children/" + childID, []sqltest.Response{sessionRows(sessionID), childList()}, http.StatusNotFound, chat.ErrSubagentNotFound.Error()},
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
	h, _ := routesWith(t, savedPolicy(), sessionRows(sessionID), answerTurnRows(storedTurn(1, "model-a", userTurn("hi", answer))),
		contextRow(), availableBlob(), analysisRow("answer-1.md", len(answer)), affected(1), eventWritten(), affected(1), eventWritten())
	res := serveJSON(h, http.MethodPost, sessionsPath+"/"+sessionID+"/analyses", `{"seq":1}`)
	if res.Code != http.StatusCreated {
		t.Fatalf("status = %d (body %s), want 201", res.Code, res.Body)
	}
	if loc := res.Header().Get("Location"); loc != "/api/items/"+itemID {
		t.Errorf("Location = %q, want /api/items/%s", loc, itemID)
	}
	var got items.Item
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.ID != itemID || got.Type != items.TypeAnalysis || got.Origin == nil || got.Origin.SessionID != sessionID ||
		got.Origin.TurnSeq == nil || *got.Origin.TurnSeq != 1 || got.Origin.Model != "model-a" {
		t.Errorf("item = %s, want the analysis with its origin", res.Body)
	}
}

func TestRoutes_SaveAnswerRefusals(t *testing.T) {
	path := sessionsPath + "/" + sessionID + "/analyses"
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
		{"an unknown session", `{"seq":1}`, []sqltest.Response{sessionRows()}, http.StatusNotFound, chat.ErrSessionNotFound.Error()},
		{"an unknown turn", `{"seq":2}`, []sqltest.Response{sessionRows(sessionID), answerTurnRows(storedTurn(1, "m", userTurn("hi", "Hello.")))}, http.StatusNotFound, chat.ErrTurnNotFound.Error()},
		{"a turn with no answer text", `{"seq":1}`, []sqltest.Response{sessionRows(sessionID), answerTurnRows(storedTurn(1, "m", priorSearch(t)))}, http.StatusBadRequest, ""},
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
