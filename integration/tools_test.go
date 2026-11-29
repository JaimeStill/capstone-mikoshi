//go:build integration

package integration_test

import (
	"encoding/json"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-web-sdk"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/integration"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const toolSession = "0190a5d1-7a2b-7c3d-8e4f-0000000000a1"

var chatPolicy = chat.Options{ReadTextCap: 4096, ExtractTextCap: 4096, EventTextCap: 4096, Reads: web.Limits{DefaultSize: 20, MaxSize: 100}}

type toolsFixture struct {
	searchFixture
	corpus corpus
	chat   *chat.Service
}

func newToolsFixture(t *testing.T) toolsFixture {
	t.Helper()
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	s := chat.New(f.sql, f.contexts, f.items, f.search, integration.Recorder(t), chatPolicy)
	if err := f.sql.Verify(t.Context()); err != nil {
		t.Fatalf("verify the statements: %v", err)
	}
	return toolsFixture{searchFixture: f, corpus: c, chat: s}
}

func (f toolsFixture) tools(contextID string, prior []protocol.Item) map[string]agent.Tool {
	out := map[string]agent.Tool{}
	for _, tool := range f.chat.Tools(contextID, toolSession, prior) {
		out[tool.Name] = tool
	}
	return out
}

type toolCall struct {
	items []protocol.Item
	raw   string
}

func callTool(t *testing.T, tool agent.Tool, args string, n int) (toolCall, error) {
	t.Helper()
	raw, err := tool.Run(t.Context(), []byte(args))
	id := "call-" + strconv.Itoa(n)
	return toolCall{raw: raw, items: []protocol.Item{
		protocol.FunctionCall{CallID: id, Name: tool.Name, Arguments: args},
		protocol.FunctionCallOutput{CallID: id, Output: raw},
	}}, err
}

func decodeOutput[T any](t *testing.T, raw string) T {
	t.Helper()
	var v T
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		t.Fatalf("output %s: %v", raw, err)
	}
	return v
}

type searchToolOutput struct {
	Hits []struct {
		Handle      string              `json:"handle"`
		Text        string              `json:"text"`
		Occurrences []search.Occurrence `json:"occurrences"`
	} `json:"hits"`
}

type readToolOutput struct {
	Item   items.Item `json:"item"`
	Chunks []struct {
		Handle string          `json:"handle"`
		Source string          `json:"source"`
		Chunk  search.ChunkKey `json:"chunk"`
		Span   search.Span     `json:"span"`
		Text   string          `json:"text"`
	} `json:"chunks"`
	Truncated bool   `json:"truncated"`
	Note      string `json:"note"`
}

type listToolOutput struct {
	Items []items.Item `json:"items"`
	More  bool         `json:"more"`
	Next  string       `json:"next"`
}

func TestTools_SearchListAndReadStayInTheSessionsContext(t *testing.T) {
	f := newToolsFixture(t)
	c := f.corpus
	ts := f.tools(c.shelf, nil)

	found, err := callTool(t, ts["search"], `{"query":"harbor","size":10,"facets":[{"field":"source","op":"eq","value":"output"}]}`, 1)
	if err != nil {
		t.Fatal(err)
	}
	hits := decodeOutput[searchToolOutput](t, found.raw).Hits
	if len(hits) == 0 {
		t.Fatal("search found no hits, want the shelf's harbor passages")
	}
	for _, h := range hits {
		if !strings.Contains(h.Text, "harbor") || len(h.Occurrences) == 0 {
			t.Errorf("hit %s = %q with %d occurrences, want a harbor passage that occurs in scope", h.Handle, h.Text, len(h.Occurrences))
		}
		for _, o := range h.Occurrences {
			if o.ItemID != c.note || o.Source != "output" {
				t.Errorf("hit %s occurs in %s as %s, want only the shelf's note's output", h.Handle, o.ItemID, o.Source)
			}
		}
	}

	listed, err := callTool(t, ts["list"], `{"size":1}`, 2)
	if err != nil {
		t.Fatal(err)
	}
	first := decodeOutput[listToolOutput](t, listed.raw)
	if len(first.Items) != 1 || !first.More || first.Next == "" {
		t.Fatalf("first page = %+v, want one item and a cursor", first)
	}
	rest, err := callTool(t, ts["list"], `{"cursor":"`+first.Next+`","size":5}`, 3)
	if err != nil {
		t.Fatal(err)
	}
	second := decodeOutput[listToolOutput](t, rest.raw)
	ids := []string{first.Items[0].ID}
	for _, it := range second.Items {
		ids = append(ids, it.ID)
	}
	slices.Sort(ids)
	want := []string{c.note, c.picture}
	slices.Sort(want)
	if !slices.Equal(ids, want) || second.More {
		t.Errorf("listed %v (more %v), want the shelf's note and picture alone", ids, second.More)
	}
	if _, err := callTool(t, ts["list"], `{"cursor":"not-a-cursor"}`, 4); err == nil || !strings.Contains(err.Error(), "cursor") {
		t.Errorf("list with a foreign cursor = %v, want a refusal naming the cursor", err)
	}

	read, err := callTool(t, ts["read"], `{"item_id":"`+c.note+`"}`, 5)
	if err != nil {
		t.Fatal(err)
	}
	out := decodeOutput[readToolOutput](t, read.raw)
	if out.Item.ID != c.note || len(out.Chunks) == 0 {
		t.Fatalf("read = %+v, want the note and its chunks", out.Item)
	}
	total := 0
	for i, ch := range out.Chunks {
		total += len(ch.Text)
		if ch.Source != "output" || ch.Chunk.SourceTextSHA256 != digest(c.noteSource) || ch.Chunk.Chunker != c.chunker {
			t.Errorf("chunk %d = %+v, want the note's output source's chunk", i, ch)
		}
		if i > 0 && ch.Chunk.Index <= out.Chunks[i-1].Chunk.Index {
			t.Errorf("chunk %d has index %d after %d, want chunk order", i, ch.Chunk.Index, out.Chunks[i-1].Chunk.Index)
		}
	}
	if !out.Truncated || total != chatPolicy.ReadTextCap || !strings.Contains(out.Note, "capped at 4096 bytes") {
		t.Errorf("read text %d bytes, truncated %v, note %q, want it cut at the 4096-byte cap and said so", total, out.Truncated, out.Note)
	}

	for _, outside := range []string{c.stranger, c.twin} {
		if _, err := callTool(t, ts["read"], `{"item_id":"`+outside+`"}`, 6); err == nil || !strings.Contains(err.Error(), "not in this chat's context") {
			t.Errorf("read of %s outside the shelf = %v, want a refusal", outside, err)
		}
	}

	handles := chat.Handles(slices.Concat(found.items, listed.items, rest.items, read.items))
	if len(handles) != len(hits)+len(out.Chunks) {
		t.Errorf("%d handles, want one per hit and per read chunk, %d, each unique", len(handles), len(hits)+len(out.Chunks))
	}
	for _, h := range hits {
		if !slices.Equal(handles[h.Handle], h.Occurrences) {
			t.Errorf("handle %s resolves to %+v, want its hit's occurrences %+v", h.Handle, handles[h.Handle], h.Occurrences)
		}
	}
	last := out.Chunks[len(out.Chunks)-1]
	resolved := handles[last.Handle]
	if len(resolved) != 1 || resolved[0] != (search.Occurrence{ItemID: c.note, Source: "output", Chunk: last.Chunk, Span: last.Span}) {
		t.Errorf("handle %s resolves to %+v, want the read chunk's occurrence", last.Handle, resolved)
	}

	again := f.tools(c.shelf, slices.Concat(found.items, read.items))
	more, err := callTool(t, again["search"], `{"query":"harbor","size":1}`, 7)
	if err != nil {
		t.Fatal(err)
	}
	next := decodeOutput[searchToolOutput](t, more.raw).Hits[0].Handle
	if _, taken := handles[next]; taken {
		t.Errorf("a later request's handle %s repeats one the session's turns hold", next)
	}
}

func TestTools_ReadOfAnItemWithoutChunksReturnsItsMetadata(t *testing.T) {
	f := newToolsFixture(t)
	bare := f.item(t, "record", "text", "never ingested")
	shelf := f.context(t, "bare", bare)
	got, err := callTool(t, f.tools(shelf, nil)["read"], `{"item_id":"`+bare+`"}`, 1)
	if err != nil {
		t.Fatal(err)
	}
	out := decodeOutput[readToolOutput](t, got.raw)
	if out.Item.ID != bare || out.Chunks == nil || len(out.Chunks) != 0 || out.Truncated {
		t.Errorf("read = %s, want the item's metadata and an empty chunk list", got.raw)
	}
}

func TestTools_RefuseMalformedArgumentsAndAnUnknownContext(t *testing.T) {
	f := newToolsFixture(t)
	ts := f.tools(f.corpus.shelf, nil)
	cases := []struct{ tool, args, want string }{
		{"search", `{"size":2}`, "query is required"},
		{"search", `{"query":"harbor","size":1000}`, "size must be between"},
		{"search", `{"query":"harbor","facets":[{"field":"source","op":"eq","value":"radio"}]}`, "source radio is not one of"},
		{"read", `{"item":"x"}`, "arguments must be"},
		{"list", `{"size":"ten"}`, "arguments must be"},
	}
	for _, c := range cases {
		if _, err := callTool(t, ts[c.tool], c.args, 1); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s %s = %v, want an error containing %q", c.tool, c.args, err, c.want)
		}
	}
	gone := f.tools("0190a5d1-7a2b-7c3d-8e4f-00000000dead", nil)
	for name, args := range map[string]string{"search": `{"query":"harbor"}`, "list": `{}`, "read": `{"item_id":"` + f.corpus.note + `"}`} {
		if _, err := callTool(t, gone[name], args, 1); err == nil || !strings.Contains(err.Error(), "context does not exist") {
			t.Errorf("%s in an unknown context = %v, want a refusal naming the context", name, err)
		}
	}
}
