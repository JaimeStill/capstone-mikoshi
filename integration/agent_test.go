//go:build integration

package integration_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/format/completions"
	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-web-sdk/webtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

func liveAgent(t *testing.T) (baseURL, model string) {
	t.Helper()
	baseURL = os.Getenv(integration.AgentEnv)
	if baseURL == "" {
		t.Skipf("%s is not set; set it to a live agent endpoint's base URL to run this test", integration.AgentEnv)
	}
	model = os.Getenv("MIKOSHI_AGENT_MODEL")
	if model == "" {
		model = "agent"
	}
	return baseURL, model
}

func liveClient(t *testing.T, baseURL string) *ai.Client {
	t.Helper()
	var opts ai.Options
	if token := os.Getenv("MIKOSHI_AGENT_TOKEN"); token != "" {
		opts.Token = func(context.Context) (string, error) { return token, nil }
	}
	client, err := ai.New(baseURL, &http.Client{Timeout: 2 * time.Minute}, completions.New(completions.Options{}), opts)
	if err != nil {
		t.Fatal(err)
	}
	return client
}

func TestAgent_LiveEndpointCompletesAToolCall(t *testing.T) {
	baseURL, _ := liveAgent(t)
	db := integration.Database(t)
	s := integration.Start(t, integration.Options{Database: db, Env: []string{"MIKOSHI_AGENT_BASE_URL=" + baseURL}})
	c := s.Client()
	ctx := createContext(t, c, explicit(contexts.Root, "live"))
	session := createSession(t, c, ctx.ID)

	st := openStream(t, t.Context(), s, messagesOf(ctx.ID, session.ID),
		"Call the list tool once, with no arguments, then tell me in one sentence how many items it returned.")
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	names := eventNames(events)
	if names[len(names)-1] != chat.EventDone {
		t.Fatalf("events = %v, last data = %s, want the answer to end with done", names, events[len(events)-1].Data)
	}
	var called, resulted, answered bool
	for _, e := range events {
		switch e.Type {
		case chat.EventToolCall:
			called = called || decodeData[chat.ToolCall](t, e).Name == "list"
		case chat.EventToolResult:
			resulted = resulted || !strings.Contains(decodeData[chat.ToolResult](t, e).Output, `"error"`)
		case chat.EventTextDelta:
			answered = true
		}
	}
	if !called || !resulted || !answered {
		t.Errorf("events = %v, want a list call, its output, and an answer", names)
	}
}

func TestAgent_LiveEndpointAcceptsAUserMessageAfterToolOutputs(t *testing.T) {
	baseURL, model := liveAgent(t)
	client := liveClient(t, baseURL)
	user := func(text string) protocol.Item {
		return protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{protocol.InputText{Text: text}}}
	}
	req := &protocol.Request{
		Model:        model,
		Instructions: "You answer from the tools' outputs.",
		Tools: []protocol.FunctionTool{{
			Name:        "list",
			Description: "Lists the context's items.",
			Parameters:  []byte(`{"type":"object","properties":{}}`),
		}},
		Input: []protocol.Item{
			user("How many items are in the context?"),
			protocol.FunctionCall{CallID: "call_1", Name: "list", Arguments: `{}`},
			protocol.FunctionCallOutput{CallID: "call_1", Output: `{"items":[]}`},
			user("Also end your answer with the word meadow."),
		},
	}
	var acc protocol.Accumulator
	for e, err := range client.GenerateStream(t.Context(), req) {
		if err != nil {
			t.Fatalf("the endpoint refused a user message after tool outputs: %v", err)
		}
		if err := acc.Add(e); err != nil {
			t.Fatal(err)
		}
	}
	resp := acc.Response()
	if resp.Status != protocol.StatusCompleted {
		t.Fatalf("response status = %s, want completed", resp.Status)
	}
	var text strings.Builder
	for _, item := range resp.Output {
		if m, ok := item.(protocol.Message); ok {
			for _, part := range m.Content {
				if o, ok := part.(protocol.OutputText); ok {
					text.WriteString(o.Text)
				}
			}
		}
	}
	if !strings.Contains(strings.ToLower(text.String()), "meadow") {
		t.Errorf("answer = %q, want it to follow the message after the tool output", text.String())
	}
}

const bookSchema = `{"type":"object","properties":{"title":{"type":"string"},"year":{"type":"integer"}},"required":["title","year"],"additionalProperties":false}`

func TestAgent_LiveEndpointExtractsSchemaConformingJSONIntoAnAnalysis(t *testing.T) {
	baseURL, model := liveAgent(t)
	served := servedModel(t, liveClient(t, baseURL), model)
	f := newSearchFixture(t, nil)
	book := f.item(t, "record", "text", "book")
	f.source(t, "book", "output", "book text")
	insertChunk(t, f.db.Pool, registerChunker(t, f.db.Pool), 0, "book text",
		"The Lighthouse at Calder Point is a novel by Ines Varga. It was first published in 1962 and tells of a keeper's last winter on the coast.")
	library := f.context(t, "library", book)
	bucket := bucketName()
	s := integration.Start(t, integration.Options{Database: f.db, Env: []string{
		"MIKOSHI_AGENT_BASE_URL=" + baseURL,
		"MIKOSHI_STORAGE_CONTAINER=" + bucket,
	}})
	client := s.Client()
	session := createSession(t, client, library)

	st := openStream(t, t.Context(), s, messagesOf(library, session.ID),
		`Call the extract tool exactly once, with name "book.json", instruction "Extract the book's title and the year it was first published.", `+
			`schema `+bookSchema+`, and item_ids ["`+book+`"]. Then tell me the title in one sentence.`)
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	var output string
	for _, e := range events {
		if e.Type == chat.EventToolResult {
			if r := decodeData[chat.ToolResult](t, e); r.Name == "extract" {
				output = r.Output
			}
		}
	}
	var out struct {
		ItemID string `json:"item_id"`
	}
	if err := json.Unmarshal([]byte(output), &out); err != nil || out.ItemID == "" {
		t.Fatalf("events = %v, extract output = %q (%v), want an extract call that saved an analysis", eventNames(events), output, err)
	}

	read := webtest.Decode[items.Item](t, client.Get(t, "/api/items/"+out.ItemID), http.StatusOK)
	if read.Type != items.TypeAnalysis || read.Name != "book.json" || read.MediaType != "application/json" {
		t.Errorf("read = %+v, want the book.json analysis, application/json", read)
	}
	if o := read.Origin; o == nil || o.ContextID != library || o.SessionID != session.ID || o.Model != served || o.Instruction == nil {
		t.Errorf("origin = %+v, want the library, the session, the instruction, and the served model %q", o, served)
	}

	dec := json.NewDecoder(bytes.NewReader(objectOf(t, integration.Bucket(t, bucket), read.SHA256)))
	dec.UseNumber()
	var content map[string]any
	if err := dec.Decode(&content); err != nil {
		t.Fatalf("decode the analysis's content: %v", err)
	}
	title, isString := content["title"].(string)
	year, isNumber := content["year"].(json.Number)
	_, yearErr := strconv.ParseInt(string(year), 10, 64)
	if len(content) != 2 || !isString || title == "" || !isNumber || yearErr != nil {
		t.Errorf("content = %v, want exactly a string title and an integer year", content)
	}
}

func servedModel(t *testing.T, client *ai.Client, model string) string {
	t.Helper()
	models, err := client.Models(t.Context())
	if err != nil {
		t.Fatalf("list the live endpoint's models: %v", err)
	}
	for _, m := range models {
		if m.ID != model {
			continue
		}
		var native struct {
			Root string `json:"root"`
		}
		if err := json.Unmarshal(m.Native, &native); err != nil || native.Root == "" {
			return model
		}
		return native.Root
	}
	t.Fatalf("the live endpoint does not list %s", model)
	return ""
}

func TestAgent_LiveEndpointStopsOnABoundAnalysisAndItsApprovalSavesItInTheTarget(t *testing.T) {
	baseURL, model := liveAgent(t)
	served := servedModel(t, liveClient(t, baseURL), model)
	f := newSearchFixture(t, nil)
	book := f.item(t, "record", "text", "lighthouse")
	f.source(t, "lighthouse", "output", "lighthouse text")
	insertChunk(t, f.db.Pool, registerChunker(t, f.db.Pool), 0, "lighthouse text",
		"The Lighthouse at Calder Point is a novel by Ines Varga. It was first published in 1962 and tells of a keeper's last winter on the coast.")
	target := f.context(t, "lighthouse-shelf", book)
	desk := f.context(t, "desk")
	bucket := bucketName()
	s := integration.Start(t, integration.Options{Database: f.db, Env: []string{
		"MIKOSHI_AGENT_BASE_URL=" + baseURL,
		"MIKOSHI_STORAGE_CONTAINER=" + bucket,
	}})
	client := s.Client()
	session := createSession(t, client, desk)

	st := openStream(t, t.Context(), s, messagesOf(desk, session.ID),
		`Call the bound_analysis tool exactly once, with target "/lighthouse-shelf", `+
			`instruction "Summarize the book in this context: its title, its author, and the year it was first published.", `+
			`and name "lighthouse.md". Then tell me in one sentence that the analysis is saved.`)
	events, err := st.rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	pending := required(t, events)
	if len(pending) != 1 || pending[0].Name != "bound_analysis" || !strings.Contains(pending[0].Arguments, target) {
		t.Fatalf("events = %v, interactions = %+v, want the bound analysis asking, its target named by id", eventNames(events), pending)
	}

	resumed := decide(t, s, decisionsOf(desk, session.ID), chat.Decision{CallID: pending[0].CallID, Decision: chat.DecisionApprove})
	names := eventNames(resumed)
	if last := resumed[len(resumed)-1]; last.Type != chat.EventDone {
		t.Fatalf("resumed events = %v, last data = %s, want the answer to end with done", names, last.Data)
	}
	var output string
	for _, e := range resumed {
		if e.Type == chat.EventToolResult {
			if r := decodeData[chat.ToolResult](t, e); r.CallID == pending[0].CallID {
				output = r.Output
			}
		}
	}
	var out boundResult
	if err := json.Unmarshal([]byte(output), &out); err != nil || out.ItemID == "" || out.Content == "" {
		t.Fatalf("resumed events = %v, bound_analysis output = %q (%v), want the saved analysis's id and content", names, output, err)
	}

	row := interactionRow(t, f.db, pending[0].ID)
	read := webtest.Decode[items.Item](t, client.Get(t, "/api/items/"+out.ItemID), http.StatusOK)
	if read.Type != items.TypeAnalysis || read.Name != "lighthouse.md" || read.MediaType != "text/markdown; charset=utf-8" ||
		read.Size != int64(len(out.Content)) {
		t.Errorf("read = %+v, want the lighthouse.md analysis, markdown, the tool output's size", read)
	}
	o := read.Origin
	if o == nil || o.ContextID != desk || o.TargetContextID != target || o.SessionID != session.ID || o.TurnSeq != nil ||
		o.Model != served || o.Instruction == nil || *o.Instruction == "" || o.Schema != nil {
		t.Fatalf("origin = %+v, want the desk, the target, the session, the instruction, and the served model %q", o, served)
	}
	if a := o.Approval; a == nil || a.DecisionID != row.decisionID || a.RequestID != row.requestID || a.DecidedAt.IsZero() {
		t.Errorf("approval = %+v, want the decision %s under request %s", o.Approval, row.decisionID, row.requestID)
	}
	if got := objectOf(t, integration.Bucket(t, bucket), read.SHA256); string(got) != out.Content {
		t.Errorf("content = %q, want the tool output's content %q", got, out.Content)
	}
	if got := countRows(t, f.db, `SELECT count(*) FROM context_item WHERE context_id = $1 AND item_id = $2`, target, out.ItemID); got != 1 {
		t.Errorf("references in the target = %d, want the analysis placed there", got)
	}
}
