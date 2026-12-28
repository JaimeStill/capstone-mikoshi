//go:build integration

package integration_test

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging/memory"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate/postgres/pgtest"
	"github.com/standards-lab/sqlate/query"

	dbadmin "github.com/JaimeStill/capstone-mikoshi/admin/database"
	"github.com/JaimeStill/capstone-mikoshi/cursor"
	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/integration"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

const toolSession = "0190a5d1-7a2b-7c3d-8e4f-0000000000a1"

var chatPolicy = chat.Options{ReadTextCap: 4096, ExtractTextCap: 4096, EventTextCap: 4096, Reads: web.Limits{DefaultSize: 20, MaxSize: 100}, SessionAge: 30 * 24 * time.Hour}

type toolsFixture struct {
	searchFixture
	corpus corpus
	chat   *chat.Service
}

func newToolsFixture(t *testing.T) toolsFixture {
	t.Helper()
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	s := chat.New(f.sql, f.contexts, f.items, f.search, integration.Recorder(t), memory.New(), chatPolicy)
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

	found, err := callTool(t, ts["search"], `{"query":"harbor","size":10,"filters":[{"field":"source","op":"eq","value":"output"}]}`, 1)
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
		{"search", `{"query":"harbor","filters":[{"field":"source","op":"eq","value":"radio"}]}`, "source radio is not one of"},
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

type historyEvent struct {
	Sequence uint64          `json:"sequence"`
	Type     string          `json:"type"`
	Subject  string          `json:"subject"`
	Data     json.RawMessage `json:"data"`
}

type historyPage struct {
	Events []historyEvent `json:"events"`
	Next   string         `json:"next"`
}

func readHistory(t *testing.T, tool agent.Tool, args string) historyPage {
	t.Helper()
	raw, err := tool.Run(t.Context(), []byte(args))
	if err != nil {
		t.Fatalf("history %s: %v", args, err)
	}
	var p historyPage
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		t.Fatalf("history output %s: %v", raw, err)
	}
	return p
}

func TestTools_HistoryReturnsOnlyTheContextsEvents(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db, Env: []string{"MIKOSHI_STORAGE_CONTAINER=" + integration.BucketName(t)}}).Client()
	stream := integration.Subscribe(t, contexts.ContextCreated.Type(), items.ItemCreated.Type(), items.ContextItemAdded.Type())

	shelf := createContext(t, c, explicit(contexts.Root, "shelf"))
	child := createContext(t, c, explicit(shelf.ID, "child"))
	inside := postRecord(t, c, "inside")
	outside := postRecord(t, c, "outside")
	c.Put(t, referencePath(shelf.ID, inside.ID), nil).Expect(t, http.StatusNoContent)
	elsewhere := createContext(t, c, explicit(contexts.Root, "elsewhere"))
	c.Put(t, referencePath(elsewhere.ID, outside.ID), nil).Expect(t, http.StatusNoContent)
	stream.AwaitType(t, items.ContextItemAdded.Type(), elsewhere.ID)

	tool := historyOf(t, db, shelf.ID)
	want := []historyEvent{
		{Type: items.ContextItemAdded.Type(), Subject: shelf.ID},
		{Type: items.ItemCreated.Type(), Subject: inside.ID},
		{Type: contexts.ContextCreated.Type(), Subject: child.ID},
		{Type: contexts.ContextCreated.Type(), Subject: shelf.ID},
	}
	all := readHistory(t, tool, `{}`)
	if len(all.Events) != len(want) || all.Next != "" {
		t.Fatalf("history = %+v, want %v and no next", all, want)
	}
	for i, e := range all.Events {
		if e.Type != want[i].Type || e.Subject != want[i].Subject {
			t.Errorf("event %d = %s %s, want %s %s", i, e.Type, e.Subject, want[i].Type, want[i].Subject)
		}
		if i > 0 && e.Sequence >= all.Events[i-1].Sequence {
			t.Errorf("event %d's sequence %d is not before %d", i, e.Sequence, all.Events[i-1].Sequence)
		}
	}

	info, err := integration.Broker(t).Info(t.Context())
	if err != nil {
		t.Fatalf("stream info: %v", err)
	}
	first := readHistory(t, tool, `{"size":2}`)
	if want := (cursor.Position{Created: info.Created, Sequence: all.Events[1].Sequence}).String(); len(first.Events) != 2 || first.Next != want {
		t.Fatalf("first page = %+v, want two events and next %s", first, want)
	}
	rest := readHistory(t, tool, `{"size":2,"cursor":"`+first.Next+`"}`)
	if len(rest.Events) != 2 || rest.Events[0].Sequence != all.Events[2].Sequence || rest.Events[1].Sequence != all.Events[3].Sequence || rest.Next != "" {
		t.Errorf("second page = %+v, want the contexts' creations and no next", rest)
	}
	created := readHistory(t, tool, `{"types":["`+items.ItemCreated.Type()+`"]}`)
	if len(created.Events) != 1 || created.Events[0].Subject != inside.ID {
		t.Errorf("item creations = %+v, want the covered item's alone", created)
	}
}

func historyOf(t *testing.T, db *pgtest.Database, contextID string) agent.Tool {
	t.Helper()
	d := data.New(db.Session(), query.MustCatalog(query.Patterns()))
	events := integration.Recorder(t)
	tree := contexts.New(d, items.FilterFields(d), events)
	its := items.New(d, integration.Objects(t, integration.BucketName(t)), tree, events, "")
	s := chat.New(d, tree, its, search.New(d, its, nil, slog.New(slog.DiscardHandler), searchPolicy), events, integration.Broker(t), chatPolicy)
	for _, tool := range s.Tools(contextID, toolSession, nil) {
		if tool.Name == "history" {
			return tool
		}
	}
	t.Fatal("no history tool")
	return agent.Tool{}
}

func deniedSession(t *testing.T, s *integration.Service, contextID string) chat.Session {
	t.Helper()
	session := createSession(t, s.Client(), contextID)
	events, err := openStream(t, t.Context(), s, messagesOf(contextID, session.ID), "list it").rest()
	if err != nil {
		t.Fatalf("read the stream: %v", err)
	}
	required(t, events)
	decide(t, s, decisionsOf(contextID, session.ID), chat.Decision{CallID: "call-1", Decision: chat.DecisionDeny})
	return session
}

func TestTools_HistoryReturnsTheScopesDecisionsAndDeletions(t *testing.T) {
	db := integration.Database(t)
	endpoint := agentEndpoint(t,
		toolReply(t, modelCall{"call-1", "list", `{}`}),
		textReply(t, "denied"),
		toolReply(t, modelCall{"call-1", "list", `{}`}),
		textReply(t, "denied"),
	)
	opts := agentOptions(db, endpoint)
	opts.Env = append(opts.Env, "MIKOSHI_STORAGE_CONTAINER="+integration.BucketName(t))
	s := integration.Start(t, opts)
	c := s.Client()
	stream := integration.Subscribe(t, chat.ChatInteractionDecided.Type(), contexts.ContextDeleted.Type(), items.ItemDeleted.Type())

	shelf := createContext(t, c, explicit(contexts.Root, "shelf"))
	elsewhere := createContext(t, c, explicit(contexts.Root, "elsewhere"))
	for _, id := range []string{shelf.ID, elsewhere.ID} {
		addRule(t, c, id, `{"tool":"list","effect":"ask"}`)
	}
	mine := deniedSession(t, s, shelf.ID)
	theirs := deniedSession(t, s, elsewhere.ID)

	child := createContext(t, c, explicit(shelf.ID, "child"))
	stranger := createContext(t, c, explicit(elsewhere.ID, "stranger"))
	inside := postRecord(t, c, "inside")
	outside := postRecord(t, c, "outside")
	c.Put(t, referencePath(shelf.ID, inside.ID), nil).Expect(t, http.StatusNoContent)
	c.Put(t, referencePath(elsewhere.ID, outside.ID), nil).Expect(t, http.StatusNoContent)
	for _, path := range []string{"/api/contexts/" + child.ID, "/api/contexts/" + stranger.ID, "/api/items/" + inside.ID, "/api/items/" + outside.ID} {
		c.Delete(t, path).Expect(t, http.StatusNoContent)
	}
	stream.AwaitType(t, chat.ChatInteractionDecided.Type(), theirs.ID)
	stream.AwaitType(t, items.ItemDeleted.Type(), outside.ID)

	want := []historyEvent{
		{Type: items.ItemDeleted.Type(), Subject: inside.ID},
		{Type: contexts.ContextDeleted.Type(), Subject: child.ID},
		{Type: chat.ChatInteractionDecided.Type(), Subject: mine.ID},
	}
	got := readHistory(t, historyOf(t, db, shelf.ID), `{"types":["`+chat.ChatInteractionDecided.Type()+`","`+contexts.ContextDeleted.Type()+`","`+items.ItemDeleted.Type()+`"]}`)
	if len(got.Events) != len(want) {
		t.Fatalf("history = %+v, want %v", got.Events, want)
	}
	for i, e := range got.Events {
		if e.Type != want[i].Type || e.Subject != want[i].Subject {
			t.Errorf("event %d = %s %s, want %s %s", i, e.Type, e.Subject, want[i].Type, want[i].Subject)
		}
	}
}

func TestTools_HistoryReturnsTheDeletionsOfWhatEnteredScopeBeforeItsParent(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db, Env: []string{"MIKOSHI_STORAGE_CONTAINER=" + integration.BucketName(t)}}).Client()
	stream := integration.Subscribe(t, contexts.ContextDeleted.Type())

	shelf := createContext(t, c, explicit(contexts.Root, "shelf"))
	outer := createContext(t, c, explicit(contexts.Root, "outer"))
	inner := createContext(t, c, explicit(outer.ID, "inner"))
	departed := createContext(t, c, explicit(outer.ID, "departed"))
	gone := createContext(t, c, explicit(outer.ID, "gone"))
	record := postRecord(t, c, "record")
	withdrawn := postRecord(t, c, "withdrawn")
	goneRecord := postRecord(t, c, "gonerec")
	for _, it := range []string{record.ID, withdrawn.ID, goneRecord.ID} {
		c.Put(t, referencePath(outer.ID, it), nil).Expect(t, http.StatusNoContent)
	}
	move(t, c, departed.ID, moveTo(contexts.Root))
	c.Delete(t, referencePath(outer.ID, withdrawn.ID)).Expect(t, http.StatusNoContent)
	c.Delete(t, "/api/contexts/"+gone.ID).Expect(t, http.StatusNoContent)
	c.Delete(t, "/api/items/"+goneRecord.ID).Expect(t, http.StatusNoContent)
	move(t, c, outer.ID, moveTo(shelf.ID))
	for _, path := range []string{"/api/items/" + record.ID, "/api/contexts/" + departed.ID, "/api/items/" + withdrawn.ID, "/api/contexts/" + inner.ID, "/api/contexts/" + outer.ID} {
		c.Delete(t, path).Expect(t, http.StatusNoContent)
	}
	stream.AwaitType(t, contexts.ContextDeleted.Type(), outer.ID)

	want := []historyEvent{
		{Type: contexts.ContextDeleted.Type(), Subject: outer.ID},
		{Type: contexts.ContextDeleted.Type(), Subject: inner.ID},
		{Type: items.ItemDeleted.Type(), Subject: record.ID},
	}
	got := readHistory(t, historyOf(t, db, shelf.ID), `{"types":["`+contexts.ContextDeleted.Type()+`","`+items.ItemDeleted.Type()+`"]}`)
	if len(got.Events) != len(want) {
		t.Fatalf("history = %+v, want %v", got.Events, want)
	}
	for i, e := range got.Events {
		if e.Type != want[i].Type || e.Subject != want[i].Subject {
			t.Errorf("event %d = %s %s, want %s %s", i, e.Type, e.Subject, want[i].Type, want[i].Subject)
		}
	}
}

func TestTools_HistoryReturnsTheContentEventsOfTheScopesItems(t *testing.T) {
	f := startIngesting(t, integration.Options{Env: []string{"MIKOSHI_STORAGE_CONTAINER=" + integration.BucketName(t)}})
	c := f.s.Client()
	content := integration.Subscribe(t, ingest.BatchCommitted.Type(), ingest.Ingested.Type(), ingest.IngestEnded.Type())

	shelf := createContext(t, c, explicit(contexts.Root, "shelf"))
	child := createContext(t, c, explicit(shelf.ID, "child"))
	elsewhere := createContext(t, c, explicit(contexts.Root, "elsewhere"))
	inside := f.postRecord(t, "inside.json", `{"inside":true}`)
	failing := f.postRecord(t, "failing.json", `{"failing":true}`)
	outside := f.postRecord(t, "outside.json", `{"outside":true}`)
	c.Put(t, referencePath(shelf.ID, inside.ID), nil).Expect(t, http.StatusNoContent)
	c.Put(t, referencePath(child.ID, failing.ID), nil).Expect(t, http.StatusNoContent)
	c.Put(t, referencePath(elsewhere.ID, outside.ID), nil).Expect(t, http.StatusNoContent)
	for _, it := range []items.Item{inside, failing, outside} {
		f.handled(t, it)
	}
	subs := f.submissions(t, 3)

	for _, it := range []items.Item{inside, outside} {
		job := submissionOf(t, subs, it).Job
		f.bunrei.Started(t, job, 1, integration.StandardProfile())
		batch := f.bunrei.Batch(t, job, batchOf(it.SHA256, chunkTexts(t, 0, 2)...))
		f.bunrei.Completed(t, job, integration.ManifestOf(t, batch))
		content.AwaitType(t, ingest.Ingested.Type(), it.SHA256)
	}
	f.bunrei.Failed(t, submissionOf(t, subs, failing).Job, 1, "the pipeline broke")
	content.AwaitType(t, ingest.IngestEnded.Type(), failing.SHA256)

	tool := historyOf(t, f.db, shelf.ID)
	got := readHistory(t, tool, `{"types":["`+ingest.BatchCommitted.Type()+`","`+ingest.Ingested.Type()+`","`+ingest.IngestEnded.Type()+`"],"size":100}`)
	want := []historyEvent{
		{Type: ingest.IngestEnded.Type(), Subject: failing.SHA256},
		{Type: ingest.Ingested.Type(), Subject: inside.SHA256},
		{Type: ingest.BatchCommitted.Type(), Subject: inside.SHA256},
	}
	if len(got.Events) != len(want) {
		t.Fatalf("history = %+v, want %v", got.Events, want)
	}
	for _, w := range want {
		if !slices.ContainsFunc(got.Events, func(e historyEvent) bool { return e.Type == w.Type && e.Subject == w.Subject }) {
			t.Errorf("history = %+v, want %s %s among it", got.Events, w.Type, w.Subject)
		}
	}
	for i := 1; i < len(got.Events); i++ {
		if got.Events[i].Sequence >= got.Events[i-1].Sequence {
			t.Errorf("event %d's sequence %d is not before %d", i, got.Events[i].Sequence, got.Events[i-1].Sequence)
		}
	}

	var schema struct {
		Properties struct {
			Types struct {
				Items struct {
					Enum []string `json:"enum"`
				} `json:"items"`
			} `json:"types"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(tool.Parameters, &schema); err != nil {
		t.Fatal(err)
	}
	for _, typ := range []string{ingest.BatchCommitted.Type(), ingest.Ingested.Type(), ingest.IngestEnded.Type()} {
		if !slices.Contains(schema.Properties.Types.Items.Enum, typ) {
			t.Errorf("types enum = %v, want %s among it", schema.Properties.Types.Items.Enum, typ)
		}
	}
}

func placedInRoot(t *testing.T, p historyPage, itemID string) bool {
	t.Helper()
	for _, e := range p.Events {
		var ref items.ReferenceData
		if err := json.Unmarshal(e.Data, &ref); err != nil {
			t.Fatalf("event %d's data %s: %v", e.Sequence, e.Data, err)
		}
		if ref.ItemID == itemID {
			return true
		}
	}
	return false
}

func TestTools_HistoryBeginsAfterTheLatestReset(t *testing.T) {
	db := integration.Database(t)
	s := integration.Start(t, integration.Options{Database: db, Env: []string{"MIKOSHI_STORAGE_CONTAINER=" + integration.BucketName(t)}})
	c := s.Client()
	stream := integration.Subscribe(t, items.ContextItemAdded.Type(), dbadmin.StateReset.Type())
	args := `{"types":["` + items.ContextItemAdded.Type() + `"],"size":100}`

	before := postRecord(t, c, "before")
	c.Put(t, referencePath(contexts.Root, before.ID), nil).Expect(t, http.StatusNoContent)
	stream.AwaitType(t, items.ContextItemAdded.Type(), contexts.Root)
	if p := readHistory(t, historyOf(t, db, contexts.Root), args); !placedInRoot(t, p, before.ID) {
		t.Fatalf("history before the reset = %+v, want the placing of %s", p.Events, before.ID)
	}

	c.Post(t, "/admin/database/state", `{"state":"empty","confirm":true}`).Expect(t, http.StatusOK)
	stream.AwaitType(t, dbadmin.StateReset.Type(), data.StateEmpty)
	after := postRecord(t, c, "after")
	c.Put(t, referencePath(contexts.Root, after.ID), nil).Expect(t, http.StatusNoContent)
	processtest.WaitFor(t, "the placing after the reset", func() bool {
		n := 0
		for _, e := range stream.Received() {
			if e.Type == items.ContextItemAdded.Type() && e.Subject == contexts.Root {
				n++
			}
		}
		return n == 2
	})

	p := readHistory(t, historyOf(t, db, contexts.Root), args)
	if placedInRoot(t, p, before.ID) || !placedInRoot(t, p, after.ID) {
		t.Errorf("history after the reset = %+v, want the placing of %s and not of %s", p.Events, after.ID, before.ID)
	}
}
