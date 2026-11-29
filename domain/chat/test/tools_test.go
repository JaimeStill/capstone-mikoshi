package chat_test

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat/internal/chattest"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const (
	itemA = "0190a5d1-7a2b-7c3d-8e4f-0000000000e1"
	itemB = "0190a5d1-7a2b-7c3d-8e4f-0000000000e2"
	shaA  = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	srcA  = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

var itemColumns = []string{"id", "type", "name", "media_type", "sha256", "size", "route", "kind", "duration", "created_at"}

func subtree() sqltest.Response {
	return sqltest.Response{Columns: []string{"id", "kind", "filter"}, Rows: [][]driver.Value{{chattest.ContextID, "explicit", nil}}}
}

func itemRows(ids ...string) sqltest.Response {
	r := sqltest.Response{Columns: itemColumns}
	for _, id := range ids {
		r.Rows = append(r.Rows, []driver.Value{id, "file", "n", "text/plain", shaA, int64(1), "text", nil, nil, chattest.Stamp})
	}
	return r
}

func chunkRows(texts ...string) sqltest.Response {
	r := sqltest.Response{Columns: []string{"kind", "source_text_sha256", "chunker", "chunk_index", "span_start", "span_end", "text"}}
	start := 0
	for i, text := range texts {
		r.Rows = append(r.Rows, []driver.Value{"output", srcA, int64(1), int64(i), int64(start), int64(start + len(text)), text})
		start += len(text)
	}
	return r
}

func tools(t *testing.T, s *chat.Service, prior ...protocol.Item) map[string]agent.Tool {
	t.Helper()
	out := map[string]agent.Tool{}
	for _, tool := range s.Tools(chattest.ContextID, chattest.SessionID, prior) {
		out[tool.Name] = tool
	}
	return out
}

func run(t *testing.T, tool agent.Tool, args string) (map[string]any, error) {
	t.Helper()
	raw, err := tool.Run(t.Context(), []byte(args))
	if err != nil {
		return nil, err
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		t.Fatalf("output %s is not a JSON object: %v", raw, err)
	}
	return out, nil
}

var calls int

func called(name, output string) []protocol.Item {
	calls++
	id := "call-" + strconv.Itoa(calls)
	return []protocol.Item{
		protocol.FunctionCall{CallID: id, Name: name, Arguments: "{}"},
		protocol.FunctionCallOutput{CallID: id, Output: output},
	}
}

func TestTools_DeclareTheirSchemas(t *testing.T) {
	s, _ := chattest.Service(t)
	got := s.Tools(chattest.ContextID, chattest.SessionID, nil)
	names := []string{}
	for _, tool := range got {
		names = append(names, tool.Name)
		var schema struct {
			Type       string         `json:"type"`
			Properties map[string]any `json:"properties"`
		}
		if err := json.Unmarshal(tool.Parameters, &schema); err != nil || schema.Type != "object" || len(schema.Properties) == 0 {
			t.Errorf("%s parameters = %s (%v), want a JSON Schema object with properties", tool.Name, tool.Parameters, err)
		}
		if tool.Description == "" || tool.Run == nil {
			t.Errorf("%s has no description or no Run", tool.Name)
		}
	}
	if !slices.Equal(names, []string{"search", "list", "read", "extract", "bound_analysis"}) {
		t.Errorf("tools = %v, want search, list, read, extract, bound_analysis", names)
	}
}

func TestTools_SearchReturnsHandledHitsInTheContext(t *testing.T) {
	occurrences := sqltest.Response{
		Columns: []string{"text_sha256", "text", "input_sha256", "kind", "source_text_sha256", "chunker", "chunk_index", "span_start", "span_end"},
		Rows: [][]driver.Value{
			{"t1", "the harbor", shaA, "output", srcA, int64(1), int64(0), int64(0), int64(10)},
			{"t2", "a harbor light", shaA, "vision", srcA, int64(1), int64(3), int64(30), int64(44)},
		},
	}
	s, rec := chattest.Service(t, subtree(), itemRows(itemA), sqltest.Response{Columns: []string{"text_sha256"}, Rows: [][]driver.Value{{"t1"}, {"t2"}}}, occurrences)
	out, err := run(t, tools(t, s)["search"], `{"query":"harbor","size":2,"facets":[{"field":"source","op":"in","value":["output","vision"]}]}`)
	if err != nil {
		t.Fatal(err)
	}
	hits := out["hits"].([]any)
	if len(hits) != 2 {
		t.Fatalf("hits = %v, want 2", hits)
	}
	first, second := hits[0].(map[string]any), hits[1].(map[string]any)
	if first["handle"] != "h1" || second["handle"] != "h2" || first["text"] != "the harbor" {
		t.Errorf("hits = %v, want h1 and h2 in rank order with their texts", hits)
	}
	occ := second["occurrences"].([]any)[0].(map[string]any)
	if occ["item_id"] != itemA || occ["source"] != "vision" || occ["chunk"].(map[string]any)["index"] != 3.0 || occ["span"].(map[string]any)["end"] != 44.0 {
		t.Errorf("occurrence = %v, want item A's vision chunk 3 at [30, 44)", occ)
	}
	lexical := chattest.CallsTo(rec, "SELECT c.text_sha256 FROM chunk")
	if len(lexical) != 1 || !reflect.DeepEqual(lexical[0].Args[1], []string{shaA}) {
		t.Errorf("lexical ranking = %+v, want it scoped to the context's item", lexical)
	}
}

func TestTools_SearchOfAnotherContextsItemsIsScopedAway(t *testing.T) {
	s, rec := chattest.Service(t, subtree(), itemRows(), sqltest.Response{Columns: []string{"text_sha256"}})
	out, err := run(t, tools(t, s)["search"], `{"query":"harbor"}`)
	if err != nil {
		t.Fatal(err)
	}
	if hits := out["hits"].([]any); len(hits) != 0 {
		t.Errorf("hits = %v, want none from an empty context", hits)
	}
	if lexical := chattest.CallsTo(rec, "SELECT c.text_sha256 FROM chunk"); len(lexical) != 1 || !reflect.DeepEqual(lexical[0].Args[1], []string{}) {
		t.Errorf("lexical ranking = %+v, want it scoped to no item", lexical)
	}
}

func TestTools_ListPagesTheContextsItems(t *testing.T) {
	s, rec := chattest.Service(t, subtree(), sqltest.WithTotal(itemRows(itemA, itemB), 3))
	out, err := run(t, tools(t, s)["list"], `{}`)
	if err != nil {
		t.Fatal(err)
	}
	listed := out["items"].([]any)
	if len(listed) != 2 || listed[0].(map[string]any)["id"] != itemA || listed[1].(map[string]any)["id"] != itemB || out["total"] != 3.0 {
		t.Errorf("list = %v, want items A and B of 3", out)
	}
	if fetch := fmt.Sprint(rec.Calls()[1].Args[3]); fetch != "3" {
		t.Errorf("page read fetches %s rows, want the default size of 2 and one more", fetch)
	}
	s, rec = chattest.Service(t, subtree(), sqltest.WithTotal(itemRows(itemA), 3))
	if _, err := run(t, tools(t, s)["list"], `{"size":1}`); err != nil {
		t.Fatal(err)
	}
	if fetch := fmt.Sprint(rec.Calls()[1].Args[3]); fetch != "2" {
		t.Errorf("page read fetches %s rows, want the size of 1 and one more", fetch)
	}
}

func TestTools_ReadReturnsTheItemsChunksInOrder(t *testing.T) {
	s, rec := chattest.Service(t, subtree(), itemRows(itemB, itemA), chunkRows("first ", "second"))
	out, err := run(t, tools(t, s)["read"], `{"item_id":"`+itemA+`"}`)
	if err != nil {
		t.Fatal(err)
	}
	if out["item"].(map[string]any)["id"] != itemA {
		t.Errorf("item = %v, want item A", out["item"])
	}
	chunks := out["chunks"].([]any)
	if len(chunks) != 2 || chunks[0].(map[string]any)["text"] != "first " || chunks[1].(map[string]any)["text"] != "second" ||
		chunks[0].(map[string]any)["handle"] != "h1" || chunks[1].(map[string]any)["handle"] != "h2" {
		t.Errorf("chunks = %v, want both, in order, as h1 and h2", chunks)
	}
	if _, ok := out["truncated"]; ok {
		t.Errorf("output = %v, want no truncation under the cap", out)
	}
	read := chattest.CallsTo(rec, "SELECT s.kind")
	if len(read) != 1 || read[0].Args[0] != shaA {
		t.Errorf("chunk read = %+v, want it by the item's content", read)
	}
}

func TestTools_ReadOfAnItemWithoutChunksReturnsItsMetadata(t *testing.T) {
	s, _ := chattest.Service(t, subtree(), itemRows(itemA), chunkRows())
	out, err := run(t, tools(t, s)["read"], `{"item_id":"`+itemA+`"}`)
	if err != nil {
		t.Fatal(err)
	}
	if out["item"].(map[string]any)["id"] != itemA || len(out["chunks"].([]any)) != 0 {
		t.Errorf("output = %v, want item A and an empty chunk list", out)
	}
}

func TestTools_ReadRefusesAnItemOutsideTheContext(t *testing.T) {
	s, rec := chattest.Service(t, subtree(), itemRows(itemA))
	_, err := run(t, tools(t, s)["read"], `{"item_id":"`+itemB+`"}`)
	if err == nil || !strings.Contains(err.Error(), "not in this chat's context") {
		t.Errorf("read = %v, want a refusal naming the context", err)
	}
	if got := chattest.CallsTo(rec, "SELECT s.kind"); len(got) != 0 {
		t.Errorf("chunk reads = %+v, want none for an item outside the context", got)
	}
}

func TestTools_ReadCapsTheText(t *testing.T) {
	cases := []struct {
		name  string
		cap   int
		texts []string
		want  []string
	}{
		{"cut within a chunk", 10, []string{"abcdef", "ghijkl", "mn"}, []string{"abcdef", "ghij"}},
		{"cut at a chunk's end", 6, []string{"abcdef", "ghijkl"}, []string{"abcdef"}},
		{"cut before a rune's end", 7, []string{"abcdef", "éa"}, []string{"abcdef"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			opts := chattest.Policy
			opts.ReadTextCap = c.cap
			s, _ := chattest.ServiceWith(t, opts, subtree(), itemRows(itemA), chunkRows(c.texts...))
			out, err := run(t, tools(t, s)["read"], `{"item_id":"`+itemA+`"}`)
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, ch := range out["chunks"].([]any) {
				got = append(got, ch.(map[string]any)["text"].(string))
			}
			if !slices.Equal(got, c.want) {
				t.Errorf("texts = %q, want %q", got, c.want)
			}
			if out["truncated"] != true || !strings.Contains(out["note"].(string), "capped at") {
				t.Errorf("output = %v, want it marked truncated with a note", out)
			}
		})
	}
}

func TestTools_RefuseMalformedAndMissingArguments(t *testing.T) {
	cases := []struct {
		tool, args, want string
	}{
		{"search", `{}`, "query is required"},
		{"search", `{"query":"  "}`, "query is required"},
		{"search", `{"query":"a","context":"` + chattest.ContextID + `"}`, "arguments must be"},
		{"search", `not json`, "arguments must be"},
		{"search", `[1]`, "arguments must be"},
		{"search", `{"query":"a","size":"2"}`, "arguments must be"},
		{"search", `{"query":"a","size":-1}`, "size must be positive"},
		{"search", `{"query":"a","facets":[{"op":"eq","value":"x"}]}`, "field is required"},
		{"search", `{"query":"a","facets":[{"field":"type","value":"x"}]}`, "op is required"},
		{"search", `{"query":"a","facets":[{"field":"type","op":"eq"}]}`, "takes one value"},
		{"search", `{"query":"a","facets":[{"field":"type","op":"in","value":[]}]}`, "non-empty array"},
		{"search", `{"query":"a","facets":[{"field":"type","op":"in","value":[{"a":1}]}]}`, "strings or numbers"},
		{"search", `{"query":"a","facets":[{"field":"type","op":"null","value":"x"}]}`, "takes no value"},
		{"list", `{"size":-1}`, "size must be between 1 and 3"},
		{"list", `{"size":4}`, "size must be between 1 and 3"},
		{"list", `{"page":2}`, "arguments must be"},
		{"read", `{}`, "item_id is required"},
		{"read", `{"item_id":"x"}`, "must be a UUID"},
		{"read", `{"item_id":7}`, "arguments must be"},
	}
	for _, c := range cases {
		t.Run(c.tool+" "+c.args, func(t *testing.T) {
			s, rec := chattest.Service(t)
			_, err := run(t, tools(t, s)[c.tool], c.args)
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Errorf("Run = %v, want an error containing %q", err, c.want)
			}
			chattest.SameOps(t, rec)
		})
	}
}

func TestTools_ASearchFacetTheSearchDoesNotTakeIsRefused(t *testing.T) {
	s, _ := chattest.Service(t)
	_, err := run(t, tools(t, s)["search"], `{"query":"a","facets":[{"field":"context","op":"eq","value":"`+chattest.ContextID+`"}]}`)
	if err == nil || !strings.Contains(err.Error(), `field "context" is not one of`) {
		t.Errorf("Run = %v, want the search's refusal of the field", err)
	}
}

func TestTools_HandlesAreUniqueAcrossCallsAndPastTheSessions(t *testing.T) {
	prior := called("read", `{"item":{"id":"`+itemB+`"},"chunks":[{"handle":"h7","source":"output","chunk":{"source_text_sha256":"`+srcA+`","chunker":1,"index":0},"span":{"start":0,"end":3},"text":"abc"}]}`)
	s, _ := chattest.Service(t, subtree(), itemRows(itemA), chunkRows("one", "two"), subtree(), itemRows(itemA), chunkRows("three"))
	ts := tools(t, s, prior...)
	first, err := ts["read"].Run(t.Context(), []byte(`{"item_id":"`+itemA+`"}`))
	if err != nil {
		t.Fatal(err)
	}
	second, err := ts["read"].Run(t.Context(), []byte(`{"item_id":"`+itemA+`"}`))
	if err != nil {
		t.Fatal(err)
	}
	session := slices.Concat(prior, called("read", first), called("read", second))
	handles := chat.Handles(session)
	keys := slices.Sorted(func(yield func(string) bool) {
		for k := range handles {
			if !yield(k) {
				return
			}
		}
	})
	if !slices.Equal(keys, []string{"h10", "h7", "h8", "h9"}) {
		t.Errorf("handles = %v, want h7 from before and h8 to h10 after it", keys)
	}
	want := []search.Occurrence{{ItemID: itemA, Source: "output", Chunk: search.ChunkKey{SourceTextSHA256: srcA, Chunker: 1, Index: 0}, Span: search.Span{Start: 0, End: 5}}}
	if !reflect.DeepEqual(handles["h10"], want) {
		t.Errorf("h10 = %+v, want %+v", handles["h10"], want)
	}
	if !reflect.DeepEqual(handles["h7"][0].ItemID, itemB) {
		t.Errorf("h7 = %+v, want the prior read's occurrence of item B", handles["h7"])
	}
}

func TestHandles_MapsSearchHitsToTheirOccurrences(t *testing.T) {
	occ := search.Occurrence{ItemID: itemA, Source: "vision", Chunk: search.ChunkKey{SourceTextSHA256: srcA, Chunker: 2, Index: 4}, Span: search.Span{Start: 1, End: 9}}
	raw, _ := json.Marshal(map[string]any{"hits": []any{map[string]any{"handle": "h3", "text": "x", "occurrences": []search.Occurrence{occ, occ}}}})
	session := slices.Concat(
		called("search", string(raw)),
		called("search", `{"error":"search: query is required"}`),
		called("list", `{"hits":[{"handle":"h9","occurrences":[]}]}`),
	)
	got := chat.Handles(session)
	if len(got) != 1 || !reflect.DeepEqual(got["h3"], []search.Occurrence{occ, occ}) {
		t.Errorf("Handles = %+v, want h3 alone, with both its occurrences", got)
	}
}
