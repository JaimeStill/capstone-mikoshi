//go:build integration

package integration_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"github.com/standards-lab/go-web-sdk/webtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

func analysesOf(contextID, sessionID string) string {
	return sessionsOf(contextID) + "/" + sessionID + "/analyses"
}

func TestChat_SaveAnswerKeepsTheTurnsTextAndItsOrigin(t *testing.T) {
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	answer := "The harbor is north [h1], not [h99]."
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "search", `{"query":"harbor","size":3}`}),
		textReply(t, answer),
	)
	bucket := bucketName()
	prompt := "Answer from the shelf, citing [hN]."
	opts := agentOptions(f.db, endpoint)
	opts.Env = append(opts.Env, "MIKOSHI_STORAGE_CONTAINER="+bucket, "MIKOSHI_AGENT_SYSTEM_PROMPT="+prompt)
	s := integration.Start(t, opts)
	client := s.Client()
	session := createSession(t, client, c.shelf)
	published := integration.Subscribe(t, items.ItemCreated.Type())

	st := openStream(t, t.Context(), s, messagesOf(c.shelf, session.ID), "where is the harbor?")
	events, err := st.rest()
	if err != nil || len(events) != 7 || events[5].Type != chat.EventTurnCommitted {
		t.Fatalf("stream = %v, %v, want a tool round trip ending with done", eventNames(events), err)
	}
	cited := decodeData[chat.TurnCommitted](t, events[5])
	before := webtest.Decode[chat.Transcript](t, client.Get(t, sessionsOf(c.shelf)+"/"+session.ID), http.StatusOK)

	res := client.Post(t, analysesOf(c.shelf, session.ID), chat.SaveAnswer{Seq: 2})
	saved := webtest.Decode[items.Item](t, res, http.StatusCreated)
	if loc := res.Header.Get("Location"); loc != "/api/items/"+saved.ID {
		t.Errorf("Location = %q, want /api/items/%s", loc, saved.ID)
	}
	if saved.Type != items.TypeAnalysis || saved.Name != "answer-2.md" || saved.MediaType != "text/markdown; charset=utf-8" ||
		saved.Size != int64(len(answer)) {
		t.Errorf("saved = %+v, want answer-2.md, markdown, the answer's size", saved)
	}
	if got := objectOf(t, integration.Bucket(t, bucket), saved.SHA256); !bytes.Equal(got, []byte(answer)) {
		t.Errorf("content = %q, want the answer byte for byte %q", got, answer)
	}

	read := webtest.Decode[items.Item](t, client.Get(t, "/api/items/"+saved.ID), http.StatusOK)
	o := read.Origin
	if o == nil {
		t.Fatalf("read = %+v, want the analysis with its origin", read)
	}
	if o.ContextID != c.shelf || o.SessionID != session.ID || o.TurnSeq == nil || *o.TurnSeq != 2 || o.Model != "served" ||
		o.SystemPrompt == nil || *o.SystemPrompt != prompt || !slices.Equal(o.Messages, []string{"where is the harbor?"}) ||
		o.Instruction != nil || o.Schema != nil {
		t.Errorf("origin = %+v, want the session's turn 2, its message, the configured prompt, and the served model", o)
	}
	wantCited, err := json.Marshal(cited.Citations)
	if err != nil {
		t.Fatal(err)
	}
	gotCited, err := json.Marshal(o.Citations)
	if err != nil {
		t.Fatal(err)
	}
	if len(o.Citations) != 1 || o.Citations[0].Handle != "h1" || !bytes.Equal(gotCited, wantCited) {
		t.Errorf("origin citations = %s, want the turn's %s", gotCited, wantCited)
	}

	e := published.AwaitType(t, items.ItemCreated.Type(), saved.ID)
	var data items.ItemData
	if err := json.Unmarshal(e.Data, &data); err != nil {
		t.Fatalf("item.created data %s: %v", e.Data, err)
	}
	if e.Extensions["correlationid"] != requestIDOf(t, res.Header) || data.Type != items.TypeAnalysis || data.Origin == nil ||
		data.Origin.ContextID != c.shelf || data.Origin.SessionID != session.ID || data.Origin.TurnSeq == nil ||
		*data.Origin.TurnSeq != 2 || data.Origin.Model != "served" || len(data.Origin.Citations) != 1 {
		t.Errorf("item.created = %s with %v, want the analysis with its origin under the save's request", e.Data, e.Extensions)
	}

	after := webtest.Decode[chat.Transcript](t, client.Get(t, sessionsOf(c.shelf)+"/"+session.ID), http.StatusOK)
	if after.Saved || !after.ActiveAt.Equal(before.ActiveAt) {
		t.Errorf("session after the save = saved %t, active %s, want unsaved and still active %s", after.Saved, after.ActiveAt, before.ActiveAt)
	}

	client.Post(t, analysesOf(c.shelf, session.ID), chat.SaveAnswer{Seq: 1}).Expect(t, http.StatusBadRequest)
	client.Post(t, analysesOf(c.shelf, session.ID), chat.SaveAnswer{Seq: 3}).Expect(t, http.StatusNotFound)
	client.Post(t, analysesOf(c.elsewhere, session.ID), chat.SaveAnswer{Seq: 2}).Expect(t, http.StatusNotFound)
	client.Post(t, sessionsOf(c.shelf)+"/x/analyses", chat.SaveAnswer{Seq: 2}).Expect(t, http.StatusBadRequest)
}
