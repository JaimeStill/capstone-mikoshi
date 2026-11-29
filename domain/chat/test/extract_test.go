package chat_test

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
)

const extractSchema = `{"type":"object","properties":{"places":{"type":"array","items":{"type":"string"}}},"required":["places"],"additionalProperties":false}`

const extracted = `{"places":["harbor","meadow"]}`

type extractions struct {
	mu   sync.Mutex
	seen []aitest.ChatRequest
}

func (e *extractions) requests() []aitest.ChatRequest {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]aitest.ChatRequest(nil), e.seen...)
}

func extractPolicy(t *testing.T, extraction aitest.Reply, replies ...aitest.Reply) (chat.Options, *extractions) {
	t.Helper()
	seen := new(extractions)
	var mu sync.Mutex
	calls := 0
	endpoint := aitest.Serve(t, aitest.Routes{ChatCompletions: func(_ context.Context, req aitest.ChatRequest) aitest.Reply {
		if req.SchemaName != "" {
			seen.mu.Lock()
			seen.seen = append(seen.seen, req)
			seen.mu.Unlock()
			return extraction
		}
		mu.Lock()
		defer mu.Unlock()
		calls++
		return replies[min(calls, len(replies))-1]
	}})
	return chattest.EndpointPolicy(t, 4, endpoint), seen
}

func extractionRow(name string, size int) sqltest.Response {
	return sqltest.Response{
		Columns: itemColumns,
		Rows:    [][]driver.Value{{chattest.ItemID, "analysis", name, "application/json", strings.Repeat("a", 64), int64(size), "text", nil, nil, chattest.Stamp}},
	}
}

func saved(name string, size int) []sqltest.Response {
	return []sqltest.Response{contextRow(), availableBlob(), extractionRow(name, size), chattest.Affected(1), chattest.EventWritten(), chattest.Affected(1), chattest.EventWritten()}
}

func extraction(ids ...string) chat.Extract {
	return chat.Extract{
		ContextID:   chattest.ContextID,
		SessionID:   chattest.SessionID,
		Name:        "places.json",
		Instruction: "List the places named.",
		Schema:      []byte(extractSchema),
		ItemIDs:     ids,
	}
}

func citedChunk(handle, item string, index, start, end int) items.Citation {
	return items.Citation{Handle: handle, Occurrences: []items.Occurrence{{
		ItemID: item, Source: "output",
		Chunk: items.ChunkKey{SourceTextSHA256: srcA, Chunker: 1, Index: index},
		Span:  items.Span{Start: start, End: end},
	}}}
}

func TestExtract_SavesTheObjectWithItsOrigin(t *testing.T) {
	opts, seen := extractPolicy(t, aitest.ChatReply{Text: " " + extracted + "\n"})
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		[]sqltest.Response{subtree(), itemRows(itemB, itemA), chunkRows("first ", "second"), chunkRows("third")},
		saved("places.json", len(extracted)),
	)...)
	got, err := s.Extract(t.Context(), extraction(itemA, itemB, itemA))
	if err != nil {
		t.Fatal(err)
	}
	if got.Item.ID != chattest.ItemID || got.Item.MediaType != "application/json" || string(got.Content) != extracted || got.Truncated {
		t.Errorf("Extract = %+v, want the saved analysis and its JSON, untruncated", got)
	}

	requests := seen.requests()
	if len(requests) != 1 {
		t.Fatalf("extraction calls = %d, want 1", len(requests))
	}
	req := requests[0]
	if req.SchemaName != "extraction" || req.Stream || !strings.Contains(string(req.Body), `"strict":true`) ||
		!strings.Contains(string(req.Body), `"additionalProperties":false`) {
		t.Errorf("request = %s, want the schema sent as a strict json_schema response format", req.Body)
	}
	if len(req.Messages) != 2 || req.Messages[0].Role != "system" || req.Messages[1].Role != "user" {
		t.Fatalf("messages = %+v, want the extraction's instructions and one user message", req.Messages)
	}
	user := req.Messages[1].Text
	order := []string{"List the places named.", itemA, "first ", "second", itemB, "third"}
	at := 0
	for _, want := range order {
		i := strings.Index(user[at:], want)
		if i < 0 {
			t.Fatalf("user message = %q, want %q after offset %d: the instruction, then each item's chunks in order", user, want, at)
		}
		at += i + len(want)
	}
	if strings.Count(user, "first ") != 1 {
		t.Errorf("user message = %q, want a repeated item read once", user)
	}

	insert := chattest.CallsTo(rec, "INSERT INTO item")
	if len(insert) != 1 || insert[0].Args[1] != "analysis" || insert[0].Args[2] != "places.json" ||
		insert[0].Args[3] != "application/json" || insert[0].Args[5] != int64(len(extracted)) {
		t.Errorf("item insert = %+v, want places.json, application/json, the trimmed object's size", insert)
	}
	origin := chattest.CallsTo(rec, "INSERT INTO analysis")
	if len(origin) != 1 {
		t.Fatalf("origin inserts = %+v, want one", origin)
	}
	cited, err := json.Marshal([]items.Citation{
		citedChunk("h1", itemA, 0, 0, 6),
		citedChunk("h2", itemA, 1, 6, 12),
		citedChunk("h3", itemB, 0, 0, 5),
	})
	if err != nil {
		t.Fatal(err)
	}
	args := origin[0].Args[1:]
	if len(args) != 13 || args[0] != chattest.ContextID || args[1] != chattest.SessionID || args[2] != nil || args[3] != "agent" ||
		args[4] != nil || args[5] != nil || args[6] != "List the places named." || args[8] != string(cited) {
		t.Errorf("origin insert args = %v, want the context, the session, no turn, the served model, the instruction, and a citation per chunk %s", args, cited)
	}
	var schema, want any
	if err := json.Unmarshal([]byte(args[7].(string)), &schema); err != nil {
		t.Fatalf("origin schema %v: %v", args[7], err)
	}
	if err := json.Unmarshal([]byte(extractSchema), &want); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(schema, want) {
		t.Errorf("origin schema = %s, want %s", args[7], extractSchema)
	}
	if touches := chattest.CallsTo(rec, "UPDATE chat_session"); len(touches) != 0 {
		t.Errorf("session writes = %+v, want none: an extraction needs no session", touches)
	}
}

func TestExtract_CapsTheTextInAll(t *testing.T) {
	opts, seen := extractPolicy(t, aitest.ChatReply{Text: extracted})
	opts.ExtractTextCap = 8
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		[]sqltest.Response{subtree(), itemRows(itemA, itemB), chunkRows("abcdef", "ghijkl"), chunkRows("mnop")},
		saved("places.json", len(extracted)),
	)...)
	got, err := s.Extract(t.Context(), extraction(itemA, itemB))
	if err != nil {
		t.Fatal(err)
	}
	if !got.Truncated {
		t.Errorf("Extract = %+v, want it marked truncated", got)
	}
	user := seen.requests()[0].Messages[1].Text
	if !strings.Contains(user, "abcdef\ngh\n") || strings.Contains(user, "ghi") || strings.Contains(user, "mnop") ||
		!strings.Contains(user, "cap of 8 bytes") {
		t.Errorf("user message = %q, want 8 bytes of text in all, the second item's left out, and the cap named", user)
	}
	cited, err := json.Marshal([]items.Citation{citedChunk("h1", itemA, 0, 0, 6), citedChunk("h2", itemA, 1, 6, 12)})
	if err != nil {
		t.Fatal(err)
	}
	if origin := chattest.CallsTo(rec, "INSERT INTO analysis"); len(origin) != 1 || origin[0].Args[9] != string(cited) {
		t.Errorf("origin insert = %+v, want a citation per chunk sent: %s", origin, cited)
	}
}

func TestExtract_Refusals(t *testing.T) {
	with := func(change func(*chat.Extract)) chat.Extract {
		in := extraction(itemA)
		change(&in)
		return in
	}
	cases := []struct {
		name      string
		in        chat.Extract
		responses []sqltest.Response
		want      error
	}{
		{"a malformed context id", with(func(in *chat.Extract) { in.ContextID = "x" }), nil, chat.ErrValidation},
		{"a malformed session id", with(func(in *chat.Extract) { in.SessionID = "" }), nil, chat.ErrValidation},
		{"an empty name", with(func(in *chat.Extract) { in.Name = "" }), nil, chat.ErrValidation},
		{"an empty instruction", with(func(in *chat.Extract) { in.Instruction = " \n" }), nil, chat.ErrValidation},
		{"no schema", with(func(in *chat.Extract) { in.Schema = nil }), nil, chat.ErrValidation},
		{"a schema that is not JSON", with(func(in *chat.Extract) { in.Schema = []byte(`{"type":`) }), nil, chat.ErrValidation},
		{"a schema that is a string", with(func(in *chat.Extract) { in.Schema = []byte(`"{\"type\":\"object\"}"`) }), nil, chat.ErrValidation},
		{"a schema of an array", with(func(in *chat.Extract) { in.Schema = []byte(`{"type":"array","items":{"type":"string"}}`) }), nil, chat.ErrValidation},
		{"a schema with no type", with(func(in *chat.Extract) { in.Schema = []byte(`{"properties":{}}`) }), nil, chat.ErrValidation},
		{"a schema with duplicate members", with(func(in *chat.Extract) { in.Schema = []byte(`{"type":"object","type":"object"}`) }), nil, chat.ErrValidation},
		{"no items", with(func(in *chat.Extract) { in.ItemIDs = nil }), nil, chat.ErrValidation},
		{"a malformed item id", with(func(in *chat.Extract) { in.ItemIDs = []string{itemA, "x"} }), nil, chat.ErrValidation},
		{"an item the context does not cover", extraction(itemA, itemB), []sqltest.Response{subtree(), itemRows(itemA), chunkRows("one")}, chat.ErrValidation},
		{"an item with no chunks", extraction(itemA, itemB), []sqltest.Response{subtree(), itemRows(itemA, itemB), chunkRows("one"), chunkRows()}, chat.ErrValidation},
		{"an unknown context", extraction(itemA), []sqltest.Response{sqltest.Response{Columns: []string{"id", "kind", "filter"}}}, chat.ErrContextNotFound},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			opts, seen := extractPolicy(t, aitest.ChatReply{Text: extracted})
			s, rec := chattest.ServiceWith(t, opts, c.responses...)
			if _, err := s.Extract(t.Context(), c.in); !errors.Is(err, c.want) {
				t.Errorf("Extract = %v, want %v", err, c.want)
			}
			if got := seen.requests(); len(got) != 0 {
				t.Errorf("extraction calls = %d, want none", len(got))
			}
			if got := chattest.CallsTo(rec, "INSERT"); len(got) != 0 {
				t.Errorf("inserts = %+v, want none", got)
			}
		})
	}
	t.Run("no agent", func(t *testing.T) {
		s, rec := chattest.Service(t)
		if _, err := s.Extract(t.Context(), extraction(itemA)); !errors.Is(err, chat.ErrNoAgent) {
			t.Errorf("Extract = %v, want ErrNoAgent", err)
		}
		chattest.SameOps(t, rec)
	})
}

func TestExtract_OutputThatIsNotAJSONObjectSavesNothing(t *testing.T) {
	for _, output := range []string{"", "not json", `["harbor"]`, `"harbor"`, "null", `{"places":`, `{"a":1}{"b":2}`} {
		t.Run(output, func(t *testing.T) {
			opts, seen := extractPolicy(t, aitest.ChatReply{Text: output})
			s, rec := chattest.ServiceWith(t, opts, subtree(), itemRows(itemA), chunkRows("one"))
			if _, err := s.Extract(t.Context(), extraction(itemA)); !errors.Is(err, chat.ErrExtractionOutput) {
				t.Errorf("Extract = %v, want ErrExtractionOutput", err)
			}
			if got := seen.requests(); len(got) != 1 {
				t.Errorf("extraction calls = %d, want 1", len(got))
			}
			if got := chattest.CallsTo(rec, "INSERT"); len(got) != 0 {
				t.Errorf("inserts = %+v, want none", got)
			}
		})
	}
}

func TestTools_ExtractSavesAnAnalysisAndOutputsItsIDAndJSON(t *testing.T) {
	opts, _ := extractPolicy(t, aitest.ChatReply{Text: extracted})
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		[]sqltest.Response{subtree(), itemRows(itemA), chunkRows("one", "two")},
		saved("places.json", len(extracted)),
	)...)
	out, err := run(t, tools(t, s)["extract"], `{"name":"places.json","instruction":"List the places named.","schema":`+extractSchema+`,"item_ids":["`+itemA+`"]}`)
	if err != nil {
		t.Fatal(err)
	}
	content, err := json.Marshal(out["content"])
	if err != nil {
		t.Fatal(err)
	}
	if out["item_id"] != chattest.ItemID || string(content) != extracted {
		t.Errorf("output = %v, want the new item's id and its JSON", out)
	}
	if _, ok := out["truncated"]; ok {
		t.Errorf("output = %v, want no truncation under the cap", out)
	}
	if origin := chattest.CallsTo(rec, "INSERT INTO analysis"); len(origin) != 1 || origin[0].Args[2] != chattest.SessionID {
		t.Errorf("origin insert = %+v, want the tool's session", origin)
	}
}

func TestTools_ExtractRefusals(t *testing.T) {
	valid := `"name":"p.json","instruction":"List the places.","schema":` + extractSchema
	cases := []struct {
		name, args, want string
		responses        []sqltest.Response
		reply            string
	}{
		{"not an object", `[1]`, "arguments must be", nil, extracted},
		{"an argument it does not take", `{` + valid + `,"item_ids":["` + itemA + `"],"model":"x"}`, "arguments must be", nil, extracted},
		{"a schema that is a string", `{"name":"p.json","instruction":"i","schema":"{}","item_ids":["` + itemA + `"]}`, "schema must be a JSON Schema object", nil, extracted},
		{"no schema", `{"name":"p.json","instruction":"i","item_ids":["` + itemA + `"]}`, "schema must be a JSON Schema object", nil, extracted},
		{"no name", `{"instruction":"i","schema":` + extractSchema + `,"item_ids":["` + itemA + `"]}`, "name must not be empty", nil, extracted},
		{"no items", `{` + valid + `}`, "at least one item", nil, extracted},
		{"an item outside the context", `{` + valid + `,"item_ids":["` + itemB + `"]}`, "not in the context", []sqltest.Response{subtree(), itemRows(itemA)}, extracted},
		{"an item with no chunks", `{` + valid + `,"item_ids":["` + itemA + `"]}`, "has no chunks", []sqltest.Response{subtree(), itemRows(itemA), chunkRows()}, extracted},
		{"output that is not an object", `{` + valid + `,"item_ids":["` + itemA + `"]}`, "not a JSON object", []sqltest.Response{subtree(), itemRows(itemA), chunkRows("one")}, `["harbor"]`},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			opts, _ := extractPolicy(t, aitest.ChatReply{Text: c.reply})
			s, rec := chattest.ServiceWith(t, opts, c.responses...)
			_, err := run(t, tools(t, s)["extract"], c.args)
			if err == nil || !strings.Contains(err.Error(), c.want) || !strings.HasPrefix(err.Error(), "extract: ") {
				t.Errorf("Run = %v, want an extract error containing %q", err, c.want)
			}
			if got := chattest.CallsTo(rec, "INSERT"); len(got) != 0 {
				t.Errorf("inserts = %+v, want none", got)
			}
		})
	}
}

func TestAnswer_TheModelsExtractCallSavesAnAnalysisWhileTheToolRuns(t *testing.T) {
	args := `{"name":"places.json","instruction":"List the places named.","schema":` + extractSchema + `,"item_ids":["` + itemA + `"]}`
	opts, seen := extractPolicy(t, aitest.ChatReply{Text: extracted},
		chattest.ToolReply(t, chattest.ModelCall{ID: "c1", Name: "extract", Args: args}),
		chattest.TextReply(t, "Saved the places."),
	)
	s, rec := chattest.ServiceWith(t, opts, chattest.Script(
		chattest.Begun(), chattest.Read(),
		chattest.Claimed(chattest.Queued(chattest.OwnID, chattest.Question)),
		[]sqltest.Response{chattest.PathRows(), subtree(), itemRows(itemA), chunkRows("the harbor")},
		saved("places.json", len(extracted)),
		chattest.Committed(chattest.Queued(chattest.OwnID, chattest.Question)),
		chattest.Claimed(), chattest.Committed(),
		chattest.Released(),
	)...)
	events, err := chattest.Answer(t.Context(), chattest.BeginAnswer(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if len(events) < 3 || events[2].Name != chat.EventToolResult {
		t.Fatalf("events = %v, want the extract call's result third", chattest.Names(events))
	}
	result := events[2].Data.(chat.ToolResult)
	var out struct {
		ItemID  string          `json:"item_id"`
		Content json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal([]byte(result.Output), &out); err != nil || out.ItemID != chattest.ItemID || string(out.Content) != extracted {
		t.Errorf("tool_result = %s (%v), want the analysis's id and its JSON", result.Output, err)
	}
	if got := seen.requests(); len(got) != 1 {
		t.Errorf("extraction calls = %d, want 1", len(got))
	}
	origin := chattest.CallsTo(rec, "INSERT INTO analysis")
	if len(origin) != 1 || origin[0].Args[1] != chattest.ContextID || origin[0].Args[2] != chattest.SessionID || origin[0].Args[3] != nil {
		t.Errorf("origin insert = %+v, want the session's context, the session, and no turn", origin)
	}
	if chattest.Names(events)[len(events)-1] != chat.EventDone {
		t.Errorf("events = %v, want the answer to end with done", chattest.Names(events))
	}
}
