//go:build integration

package integration_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-ai/format/completions"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging/memory"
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
	bucket := integration.BucketName(t)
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

const placesSchema = `{"type":"object","properties":{"places":{"type":"array","items":{"type":"string"}}},"required":["places"],"additionalProperties":false}`

func TestChat_TheModelsExtractCallSavesAnAnalysisThatOutlivesTheAnswer(t *testing.T) {
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	extracted := `{"places":["harbor","meadow"]}`
	args := `{"name":"places.json","instruction":"List the places named.","schema":` + placesSchema + `,"item_ids":["` + c.note + `"]}`
	gate := new(aitest.Gate)
	held := textReply(t, "never")
	held.Hold, held.HoldAfter = gate, 1
	var mu sync.Mutex
	var extractions []aitest.ChatRequest
	endpoint := aitest.Serve(t, aitest.Routes{ChatCompletions: func(_ context.Context, req aitest.ChatRequest) aitest.Reply {
		if req.SchemaName != "" {
			mu.Lock()
			extractions = append(extractions, req)
			mu.Unlock()
			return aitest.ChatReply{Text: extracted}
		}
		if req.Arrival == 1 {
			return toolReply(t, modelCall{"call-1", "extract", args})
		}
		return held
	}})
	bucket := integration.BucketName(t)
	opts := agentOptions(f.db, endpoint)
	opts.Env = append(opts.Env, "MIKOSHI_STORAGE_CONTAINER="+bucket)
	s := integration.Start(t, opts)
	client := s.Client()
	session := createSession(t, client, c.shelf)
	published := integration.Subscribe(t, items.ItemCreated.Type())

	reqCtx, cancel := context.WithCancel(t.Context())
	st := openStream(t, reqCtx, s, messagesOf(c.shelf, session.ID), "which places does the note name?")
	var result chat.ToolResult
	for {
		e := st.next(t)
		if e.Type == chat.EventToolResult {
			result = decodeData[chat.ToolResult](t, e)
			break
		}
	}
	gate.Await(t, 1)
	cancel()
	processtest.WaitFor(t, "the lease released", func() bool { return !leased(t, f.db, session.ID) })

	var out struct {
		ItemID  string          `json:"item_id"`
		Content json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal([]byte(result.Output), &out); err != nil || out.ItemID == "" || string(out.Content) != extracted {
		t.Fatalf("tool_result = %s (%v), want the analysis's id and its JSON", result.Output, err)
	}
	mu.Lock()
	sent := slices.Clone(extractions)
	mu.Unlock()
	if len(sent) != 1 || sent[0].SchemaName != "extraction" || !bytes.Contains(sent[0].Body, []byte(`"strict":true`)) ||
		!strings.Contains(sent[0].Messages[len(sent[0].Messages)-1].Text, "passage") {
		t.Errorf("extraction requests = %d, want one strict json_schema call carrying the note's text", len(sent))
	}

	read := webtest.Decode[items.Item](t, client.Get(t, "/api/items/"+out.ItemID), http.StatusOK)
	if read.Type != items.TypeAnalysis || read.Name != "places.json" || read.MediaType != "application/json" || read.Size != int64(len(extracted)) {
		t.Errorf("read = %+v, want the places.json analysis, application/json, standing after the answer's cancellation", read)
	}
	if got := objectOf(t, integration.Bucket(t, bucket), read.SHA256); !bytes.Equal(got, []byte(extracted)) {
		t.Errorf("content = %q, want the model's object %q", got, extracted)
	}
	o := read.Origin
	if o == nil || o.ContextID != c.shelf || o.SessionID != session.ID || o.TurnSeq != nil || o.Model != "agent" ||
		o.SystemPrompt != nil || o.Messages != nil || o.Instruction == nil || *o.Instruction != "List the places named." {
		t.Fatalf("origin = %+v, want the shelf, the session, no turn, the model the extraction's response reports, and the instruction", o)
	}
	var gotSchema, wantSchema any
	if err := json.Unmarshal(o.Schema, &gotSchema); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(placesSchema), &wantSchema); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(gotSchema, wantSchema) {
		t.Errorf("origin schema = %s, want %s", o.Schema, placesSchema)
	}
	chunks := countRows(t, f.db, `SELECT count(DISTINCT (s.kind, c.source_text_sha256, c.chunker, c.chunk_index))
FROM chunk c JOIN source s ON s.text_sha256 = c.source_text_sha256 JOIN item i ON i.sha256 = s.input_sha256
WHERE i.id = $1`, c.note)
	if len(o.Citations) == 0 || len(o.Citations) != chunks {
		t.Errorf("origin citations = %d, want one per chunk of the note, %d", len(o.Citations), chunks)
	}
	for i, cit := range o.Citations {
		if cit.Handle != "h"+strconv.Itoa(i+1) || len(cit.Occurrences) != 1 || cit.Occurrences[0].ItemID != c.note ||
			cit.Occurrences[0].Source != "output" || cit.Occurrences[0].Chunk.Chunker != c.chunker {
			t.Errorf("citation %d = %+v, want h%d, one occurrence of a note chunk", i, cit, i+1)
		}
	}

	e := published.AwaitType(t, items.ItemCreated.Type(), out.ItemID)
	var data items.ItemData
	if err := json.Unmarshal(e.Data, &data); err != nil {
		t.Fatalf("item.created data %s: %v", e.Data, err)
	}
	if e.Extensions["correlationid"] != requestIDOf(t, st.res.Header) || data.Type != items.TypeAnalysis ||
		data.MediaType != "application/json" || data.Origin == nil || data.Origin.ContextID != c.shelf ||
		data.Origin.SessionID != session.ID || data.Origin.TurnSeq != nil || data.Origin.Model != "agent" ||
		len(data.Origin.Citations) != len(o.Citations) {
		t.Errorf("item.created = %s with %v, want the analysis, no turn, under the message's request", e.Data, e.Extensions)
	}
	if !bytes.Contains(e.Data, []byte(`"origin"`)) || bytes.Contains(e.Data, []byte(`"turn_seq"`)) {
		t.Errorf("item.created data = %s, want an origin without turn_seq", e.Data)
	}
}

func TestChat_ExtractionRefusalsSaveNothing(t *testing.T) {
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	opts := chatPolicy
	endpoint := aitest.Serve(t, aitest.Routes{ChatCompletions: func(context.Context, aitest.ChatRequest) aitest.Reply {
		return aitest.ChatReply{Text: `["harbor"]`}
	}})
	client, err := ai.New(endpoint.URL(), http.DefaultClient, completions.New(completions.Options{}), ai.Options{})
	if err != nil {
		t.Fatal(err)
	}
	opts.Agent, opts.Model, opts.MaxCalls, opts.MaxSubagents, opts.Lease = client, "agent", 2, 4, time.Minute
	s := chat.New(f.sql, f.contexts, f.items, f.search, integration.Recorder(t), memory.New(), opts)
	in := func(ids ...string) chat.Extract {
		return chat.Extract{ContextID: c.shelf, SessionID: toolSession, Name: "p.json", Instruction: "List the places.", Schema: []byte(placesSchema), ItemIDs: ids}
	}
	before := countRows(t, f.db, "SELECT count(*) FROM analysis")
	for name, tc := range map[string]struct {
		in   chat.Extract
		want error
	}{
		"an item outside the context":  {in(c.stranger), chat.ErrValidation},
		"output that is not an object": {in(c.note), chat.ErrExtractionOutput},
	} {
		if _, err := s.Extract(t.Context(), tc.in); !errors.Is(err, tc.want) {
			t.Errorf("%s: Extract = %v, want %v", name, err, tc.want)
		}
	}
	if after := countRows(t, f.db, "SELECT count(*) FROM analysis"); after != before {
		t.Errorf("analyses = %d, want %d: a refused extraction saves nothing", after, before)
	}
}
