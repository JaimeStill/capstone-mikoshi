//go:build integration

package integration_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"
	"uuid"

	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/postgres/pgtest"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

var searchPolicy = search.Options{
	RRFK:          60,
	Candidates:    10,
	EFSearch:      100,
	IterativeScan: "relaxed_order",
	DefaultSize:   5,
	MaxSize:       10,
}

const (
	embeddingModel = "multilingual-e5-large"
	embeddingToken = "sk-embedding-token"
)

type searchFixture struct {
	db       *pgtest.Database
	sql      *data.Database
	contexts *contexts.Service
	items    *items.Service
	search   *search.Service
	logs     *bytes.Buffer
}

func newSearchFixture(t *testing.T, emb search.Embedder) searchFixture {
	t.Helper()
	db := integration.Migrated(t)
	d := data.New(db.Session(), query.MustCatalog(query.Patterns()))
	events := integration.Recorder(t)
	tree := contexts.New(d, items.FilterFields(d), events)
	its := items.New(d, integration.Objects(t, integration.BucketName(t)), tree, events, "")
	logs := &bytes.Buffer{}
	s := search.New(d, its, emb, slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})), searchPolicy)
	if err := d.Verify(t.Context()); err != nil {
		t.Fatalf("verify the statements: %v", err)
	}
	return searchFixture{db: db, sql: d, contexts: tree, items: its, search: s, logs: logs}
}

type fixedEmbedder struct {
	vector []float32
	texts  []string
}

func (e *fixedEmbedder) Embed(_ context.Context, text string) ([]float32, error) {
	e.texts = append(e.texts, text)
	return e.vector, nil
}

func (f searchFixture) item(t *testing.T, typ, route, content string) string {
	t.Helper()
	id := uuid.NewV7().String()
	exec(t, f.db.Pool, "INSERT INTO blob (sha256, size, status) VALUES ($1, 1, 'available') ON CONFLICT DO NOTHING", digest(content))
	exec(t, f.db.Pool, "INSERT INTO item (id, type, name, media_type, sha256, size, route) VALUES ($1, $2, 'n', 'text/plain', $3, 1, $4)",
		id, typ, digest(content), route)
	return id
}

func (f searchFixture) source(t *testing.T, content, kind, text string) {
	t.Helper()
	exec(t, f.db.Pool, "INSERT INTO source_occurrence (input_sha256, part_id, part_sha256, content_type, depth) VALUES ($1, '/', $1, 'text/plain', 0) ON CONFLICT DO NOTHING",
		digest(content))
	exec(t, f.db.Pool, "INSERT INTO source (input_sha256, part_id, kind, text_sha256) VALUES ($1, '/', $2, $3)", digest(content), kind, digest(text))
}

func (f searchFixture) context(t *testing.T, name string, refs ...string) string {
	t.Helper()
	c, err := f.contexts.Create(t.Context(), contexts.CreateContext{ParentID: contexts.Root, Name: name, Kind: contexts.KindExplicit})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range refs {
		if err := f.items.Place(t.Context(), c.ID, id); err != nil {
			t.Fatal(err)
		}
	}
	return c.ID
}

func vectorOf(dims int, seed float64) []float32 {
	out := make([]float32, dims)
	for i, part := range strings.Split(strings.Trim(vectorLiteral(dims, seed), "[]"), ",") {
		v, _ := strconv.ParseFloat(part, 32)
		out[i] = float32(v)
	}
	return out
}

type corpus struct {
	shelf, elsewhere              string
	note, picture, twin, stranger string
	chunker                       int
	inScope                       map[string]bool
	shared, failed                string
	noteSource, pictureSource     string
}

func seedCorpus(t *testing.T, f searchFixture) corpus {
	t.Helper()
	c := corpus{
		note:          f.item(t, "record", "text", "note"),
		twin:          f.item(t, "file", "text", "note"),
		picture:       f.item(t, "file", "vision", "picture"),
		stranger:      f.item(t, "file", "text", "stranger"),
		inScope:       map[string]bool{},
		noteSource:    "note text",
		pictureSource: "picture text",
	}
	c.shelf = f.context(t, "shelf", c.note, c.picture)
	c.elsewhere = f.context(t, "elsewhere", c.twin, c.stranger)
	f.source(t, "note", "output", c.noteSource)
	f.source(t, "picture", "vision", c.pictureSource)
	f.source(t, "stranger", "output", "stranger text")

	chunker := registerChunker(t, f.db.Pool)
	c.chunker = chunker
	fixtures, err := f.db.Pool.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	sources := []string{c.noteSource, c.pictureSource, "stranger text", "stranger text"}
	for i := range fixturesAboveTheSortThreshold {
		topic := "meadow"
		if i%10 == 0 {
			topic = "harbor"
		}
		source := sources[i%4]
		sum := insertChunk(t, fixtures, chunker, i, source, fmt.Sprintf("passage %d about the %s", i, topic))
		exec(t, fixtures, "INSERT INTO embedding (chunk_text_sha256, space, embedding) VALUES ($1, 1, $2)", sum, vectorLiteral(1024, float64(i)))
		c.inScope[sum] = source != "stranger text"
	}
	c.shared = insertChunk(t, fixtures, chunker, fixturesAboveTheSortThreshold, c.noteSource, "harbor harbor harbor shared")
	insertChunk(t, fixtures, chunker, fixturesAboveTheSortThreshold, "stranger text", "harbor harbor harbor shared")
	exec(t, fixtures, "INSERT INTO embedding (chunk_text_sha256, space, embedding) VALUES ($1, 1, $2)", c.shared, vectorLiteral(1024, 8))
	c.failed = insertChunk(t, fixtures, chunker, fixturesAboveTheSortThreshold+1, c.noteSource, "the beacon failed to embed")
	exec(t, fixtures, "INSERT INTO embedding (chunk_text_sha256, space, error) VALUES ($1, 1, 'the endpoint refused')", c.failed)
	c.inScope[c.shared], c.inScope[c.failed] = true, true
	if err := fixtures.Commit(); err != nil {
		t.Fatalf("commit the fixtures: %v", err)
	}
	exec(t, f.db.Pool, "ANALYZE")
	return c
}

func occurrenceItems(r search.Result) []string {
	var ids []string
	for _, h := range r.Hits {
		for _, o := range h.Occurrences {
			if !slices.Contains(ids, o.ItemID) {
				ids = append(ids, o.ItemID)
			}
		}
	}
	slices.Sort(ids)
	return ids
}

func TestSearch_NearestNeighbourStatementScansSpaceOnesIndex(t *testing.T) {
	emb := &fixedEmbedder{vector: vectorOf(1024, 8)}
	f := newSearchFixture(t, emb)
	c := seedCorpus(t, f)
	ctx := t.Context()

	stmts := searchStatements(t, f.sql)
	scope := []string{digest("note"), digest("picture")}
	args := map[string]any{
		"vector":         vectorLiteral(1024, 8),
		"items":          scope,
		"kinds":          search.SourceKinds(),
		"candidates":     searchPolicy.Candidates,
		"ef_search":      strconv.Itoa(searchPolicy.EFSearch),
		"iterative_scan": searchPolicy.IterativeScan,
	}
	plan := explainNearest(t, f.db, stmts, "EXPLAIN", args)
	if !strings.Contains(plan, "Index Scan using "+spaceOneIndex+" ") {
		t.Errorf("plan of the nearest-neighbour statement does not scan %s:\n%s", spaceOneIndex, plan)
	}

	r, err := f.search.Search(ctx, search.Request{Context: c.shelf, Query: "harbor", Size: searchPolicy.MaxSize})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(emb.texts, []string{"query: harbor"}) {
		t.Errorf("embedded texts = %q, want the space's query prefix before the query", emb.texts)
	}
	if r.Reason != "" || len(r.Hits) != searchPolicy.MaxSize {
		t.Fatalf("search = %d hits, reason %q, want %d hybrid hits", len(r.Hits), r.Reason, searchPolicy.MaxSize)
	}
	semantic := 0
	for _, h := range r.Hits {
		if !c.inScope[h.TextSHA256] || len(h.Occurrences) == 0 {
			t.Errorf("hit %s (%q) is not an in-scope chunk text with its occurrences", h.TextSHA256, h.Text)
		}
		if h.Ranks.Semantic != nil {
			semantic++
		}
	}
	if semantic == 0 {
		t.Errorf("no hit has a semantic rank: %+v", r.Hits)
	}
	if got, want := occurrenceItems(r), sortedStrings(c.note, c.picture); !slices.Equal(got, want) {
		t.Errorf("occurrences name items %v, want the shelf's %v", got, want)
	}

	narrowed, err := f.search.Search(ctx, search.Request{
		Context: c.shelf, Query: "harbor",
		Filters: []query.Filter{{Field: "route", Op: query.OpEq, Value: "vision"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(narrowed.Hits) == 0 || !slices.Equal(occurrenceItems(narrowed), []string{c.picture}) {
		t.Errorf("route vision narrows to items %v over %d hits, want the picture alone", occurrenceItems(narrowed), len(narrowed.Hits))
	}
}

func searchStatements(t *testing.T, d *data.Database) *query.Statements {
	t.Helper()
	for _, e := range d.Registry() {
		if e.Name == "search" {
			return e.Statements
		}
	}
	t.Fatal("the search statements are not registered")
	return nil
}

func bindStatement(st query.Statement, args map[string]any) []any {
	out := make([]any, 0, len(st.Params()))
	for _, p := range st.Params() {
		out = append(out, args[p])
	}
	return out
}

func explainNearest(t *testing.T, db *pgtest.Database, stmts *query.Statements, explain string, args map[string]any) string {
	t.Helper()
	ctx := t.Context()
	tx, err := db.Pool.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback() }()
	settings := stmts.Statement("scan_settings")
	if _, err := tx.ExecContext(ctx, settings.Text(), bindStatement(settings, args)...); err != nil {
		t.Fatalf("scan settings: %v", err)
	}
	nearest := stmts.Statement("nearest_space_1")
	rows, err := tx.QueryContext(ctx, explain+" "+nearest.Text(), bindStatement(nearest, args)...)
	if err != nil {
		t.Fatalf("%s the nearest-neighbour statement: %v", explain, err)
	}
	defer func() { _ = rows.Close() }()
	var plan []string
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatalf("read the plan: %v", err)
		}
		plan = append(plan, line)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("%s the nearest-neighbour statement: %v", explain, err)
	}
	return strings.Join(plan, "\n")
}

func sortedStrings(s ...string) []string {
	slices.Sort(s)
	return s
}

func TestSearch_HitsCarryTheirInScopeOccurrencesAndRanks(t *testing.T) {
	f := newSearchFixture(t, &fixedEmbedder{vector: vectorOf(1024, 8)})
	c := seedCorpus(t, f)
	ctx := t.Context()

	r, err := f.search.Search(ctx, search.Request{Context: c.shelf, Query: "harbor shared"})
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Hits) == 0 || r.Hits[0].TextSHA256 != c.shared {
		t.Fatalf("hits = %+v, want the shared text first", r.Hits)
	}
	top := r.Hits[0]
	want := []search.Occurrence{{ItemID: c.note, Source: "output", Chunk: search.ChunkKey{SourceTextSHA256: digest(c.noteSource), Chunker: c.chunker, Index: fixturesAboveTheSortThreshold}, Span: search.Span{Start: 0, End: len(top.Text)}}}
	if top.Text != "harbor harbor harbor shared" || !slices.Equal(top.Occurrences, want) {
		t.Errorf("shared hit = %+v, want its text and only the note's occurrence, not the twin's or the stranger's", top)
	}
	if top.Ranks.Lexical == nil || *top.Ranks.Lexical != 1 {
		t.Errorf("shared hit's lexical rank = %v, want 1", top.Ranks.Lexical)
	}

	failed, err := f.search.Search(ctx, search.Request{Context: c.shelf, Query: "beacon"})
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(failed.Hits, func(h search.Hit) bool { return h.TextSHA256 == c.failed })
	if i < 0 || failed.Hits[i].Ranks.Lexical == nil || failed.Hits[i].Ranks.Semantic != nil {
		t.Errorf("hits = %+v, want the chunk whose embedding failed ranked lexically only", failed.Hits)
	}

	output, err := f.search.Search(ctx, search.Request{
		Context: c.shelf, Query: "harbor",
		Filters: []query.Filter{{Field: "source", Op: query.OpEq, Value: "output"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, h := range output.Hits {
		for _, o := range h.Occurrences {
			if o.Source != "output" || o.ItemID != c.note {
				t.Errorf("source output: occurrence %+v, want the note's output alone", o)
			}
		}
	}
	if len(output.Hits) == 0 {
		t.Error("source output found nothing")
	}

	typed, err := f.search.Search(ctx, search.Request{
		Context: c.shelf, Query: "harbor",
		Filters: []query.Filter{{Field: "type", Op: query.OpEq, Value: "record"}, {Field: "created_at", Op: query.OpLe, Value: "2999-01-01T00:00:00Z"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if typed.Reason != "" || !slices.Equal(occurrenceItems(typed), []string{c.note}) {
		t.Errorf("type record = items %v, reason %q, want the note, ranked hybrid", occurrenceItems(typed), typed.Reason)
	}

	r, err = f.search.Search(ctx, search.Request{Context: c.elsewhere, Query: "harbor shared"})
	if err != nil {
		t.Fatal(err)
	}
	shared := slices.IndexFunc(r.Hits, func(h search.Hit) bool { return h.TextSHA256 == c.shared })
	if shared != 0 || !slices.Equal(occurrenceItems(search.Result{Hits: r.Hits[:1]}), sortedStrings(c.twin, c.stranger)) ||
		!slices.Equal(occurrenceItems(r), sortedStrings(c.twin, c.stranger)) {
		t.Errorf("elsewhere = %+v, want the shared text first, occurring in the twin, which shares the note's content, and the stranger, and no other item", r.Hits)
	}
}

func TestSearch_ActiveSpaceAndItsAbsence(t *testing.T) {
	emb := &fixedEmbedder{vector: vectorOf(1024, 1)}
	f := newSearchFixture(t, emb)
	ctx := t.Context()
	shelf := f.context(t, "shelf")

	space, err := f.search.Space(ctx)
	if err != nil || space != (search.Space{ID: 1, Dimensions: 1024, Metric: "cosine", QueryPrefix: "query: "}) {
		t.Errorf("Space = %+v, %v, want space 1", space, err)
	}

	exec(t, f.db.Pool, "UPDATE embedding_space SET active = false")
	if _, err := f.search.Space(ctx); !errors.Is(err, search.ErrNoActiveSpace) {
		t.Errorf("Space with none active = %v, want ErrNoActiveSpace", err)
	}
	r, err := f.search.Search(ctx, search.Request{Context: shelf, Query: "q"})
	if err != nil || r.Reason != search.ReasonNoActiveSpace {
		t.Errorf("search with none active = %+v, %v, want a lexical result for no active space", r, err)
	}
	if n := len(emb.texts); n != 0 {
		t.Errorf("search with none active embedded %d texts, want none", n)
	}
}

func TestSearch_LexicalOnlyWithNoEndpoint(t *testing.T) {
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	const text = "harbor shared"
	r, err := f.search.Search(t.Context(), search.Request{Context: c.shelf, Query: text})
	if err != nil {
		t.Fatal(err)
	}
	if r.Reason != search.ReasonNoEndpoint || len(r.Hits) == 0 || r.Hits[0].TextSHA256 != c.shared {
		t.Errorf("search = reason %q over %d hits, want %q and the shared text first", r.Reason, len(r.Hits), search.ReasonNoEndpoint)
	}
	for _, h := range r.Hits {
		if h.Ranks.Semantic != nil || h.Ranks.Lexical == nil {
			t.Errorf("hit %s ranks %+v, want a lexical rank alone", h.TextSHA256, h.Ranks)
		}
	}
	logs := f.logs.String()
	if !strings.Contains(logs, "level=DEBUG") || !strings.Contains(logs, "reason="+string(search.ReasonNoEndpoint)) {
		t.Errorf("logs = %q, want a DEBUG record naming %s", logs, search.ReasonNoEndpoint)
	}
	if strings.Contains(logs, text) {
		t.Errorf("logs = %q, want no query", logs)
	}
}

func TestSearch_Refusals(t *testing.T) {
	f := newSearchFixture(t, nil)
	shelf := f.context(t, "shelf")
	cases := []struct {
		name string
		r    search.Request
		want error
	}{
		{"a malformed context", search.Request{Context: "x", Query: "q"}, search.ErrValidation},
		{"an unknown context", search.Request{Context: uuid.NewV7().String(), Query: "q"}, search.ErrContextNotFound},
		{"an empty query", search.Request{Context: shelf, Query: " "}, search.ErrValidation},
		{"a size above the maximum", search.Request{Context: shelf, Query: "q", Size: searchPolicy.MaxSize + 1}, search.ErrValidation},
		{"a filter the search does not take", search.Request{Context: shelf, Query: "q", Filters: []query.Filter{{Field: "name", Op: query.OpEq, Value: "n"}}}, search.ErrValidation},
		{"an unknown source kind", search.Request{Context: shelf, Query: "q", Filters: []query.Filter{{Field: "source", Op: query.OpEq, Value: "summary"}}}, search.ErrValidation},
		{"a value its field does not read", search.Request{Context: shelf, Query: "q", Filters: []query.Filter{{Field: "duration", Op: query.OpGt, Value: "long"}}}, search.ErrValidation},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := f.search.Search(t.Context(), tc.r); !errors.Is(err, tc.want) {
				t.Errorf("Search = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestSearch_ASpaceWithoutItsNearestNeighbourStatementFailsStartup(t *testing.T) {
	f := newSearchFixture(t, nil)
	exec(t, f.db.Pool,
		"INSERT INTO embedding_space (id, capability, served_model, settings, dimensions, metric, query_prefix) VALUES (2, 'embeddings', 'other', '{}', 8, 'l2', '')")
	err := f.sql.Verify(t.Context())
	if err == nil || !strings.Contains(err.Error(), "embedding space 2 has no nearest-neighbour statement") {
		t.Errorf("Verify = %v, want space 2 named for its missing nearest-neighbour statement", err)
	}
}

func searchPath(contextID string, params url.Values) string {
	return "/api/contexts/" + contextID + "/search?" + params.Encode()
}

func responseItems(r search.Response) []string {
	return occurrenceItems(search.Result{Hits: r.Hits})
}

func TestSearch_RouteAnswersHybridHitsNarrowedByFilters(t *testing.T) {
	endpoint := aitest.Serve(t, aitest.Routes{
		Embeddings: func(context.Context, aitest.EmbeddingRequest) aitest.Reply {
			return aitest.EmbeddingsReply{Vectors: [][]float32{vectorOf(1024, 8)}}
		},
	})
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	client := integration.Start(t, integration.Options{Database: f.db, Env: []string{
		"MIKOSHI_EMBEDDING_BASE_URL=" + endpoint.URL(),
		"MIKOSHI_EMBEDDING_MODEL=" + embeddingModel,
		"MIKOSHI_EMBEDDING_TOKEN=" + embeddingToken,
		"MIKOSHI_SEARCH_CANDIDATES=" + strconv.Itoa(searchPolicy.Candidates),
		"MIKOSHI_SEARCH_DEFAULT_SIZE=" + strconv.Itoa(searchPolicy.DefaultSize),
		"MIKOSHI_SEARCH_MAX_SIZE=" + strconv.Itoa(searchPolicy.MaxSize),
	}}).Client()

	res := client.Get(t, searchPath(c.shelf, url.Values{"q": {"harbor"}, "size": {strconv.Itoa(searchPolicy.MaxSize)}}))
	r := webtest.Decode[search.Response](t, res, http.StatusOK)
	if !r.Semantic.Ran || r.Semantic.Reason != "" || len(r.Hits) != searchPolicy.MaxSize {
		t.Fatalf("search = %d hits, semantic %+v, want %d hybrid hits", len(r.Hits), r.Semantic, searchPolicy.MaxSize)
	}
	reqs := endpoint.Requests()
	if len(reqs) != 1 || reqs[0].Header.Get("Authorization") != "Bearer "+embeddingToken {
		t.Fatalf("embedding requests = %+v, want one bearing the token", reqs)
	}
	var sent struct {
		Model string   `json:"model"`
		Input []string `json:"input"`
	}
	if err := json.Unmarshal(reqs[0].Body, &sent); err != nil || sent.Model != embeddingModel || !slices.Equal(sent.Input, []string{"query: harbor"}) {
		t.Errorf("embedding request = %+v, %v, want the model and the space's query prefix before the query", sent, err)
	}
	semantic := 0
	for _, h := range r.Hits {
		if !c.inScope[h.TextSHA256] || len(h.Occurrences) == 0 || h.Text == "" {
			t.Errorf("hit %s (%q) is not an in-scope chunk text with its occurrences", h.TextSHA256, h.Text)
		}
		if h.Ranks.Semantic != nil {
			semantic++
		}
	}
	if semantic == 0 {
		t.Errorf("no hit has a semantic rank: %+v", r.Hits)
	}
	if got, want := responseItems(r), sortedStrings(c.note, c.picture); !slices.Equal(got, want) {
		t.Errorf("occurrences name items %v, want the shelf's %v", got, want)
	}
	var shape struct {
		Hits []struct {
			Ranks map[string]*int `json:"ranks"`
		} `json:"hits"`
		Semantic map[string]any `json:"semantic"`
	}
	res.JSON(t, &shape)
	if len(shape.Semantic) != 1 || shape.Semantic["ran"] != true {
		t.Errorf("semantic = %v, want {\"ran\": true} alone", shape.Semantic)
	}
	for _, h := range shape.Hits {
		if _, ok := h.Ranks["lexical"]; !ok {
			t.Errorf("ranks = %v, want lexical present, null when absent", h.Ranks)
		}
		if _, ok := h.Ranks["semantic"]; !ok {
			t.Errorf("ranks = %v, want semantic present, null when absent", h.Ranks)
		}
	}

	narrowed := webtest.Decode[search.Response](t, client.Get(t, searchPath(c.shelf, url.Values{"q": {"harbor"}, "route[eq]": {"vision"}})), http.StatusOK)
	if len(narrowed.Hits) == 0 || !slices.Equal(responseItems(narrowed), []string{c.picture}) {
		t.Errorf("route[eq]=vision narrows to items %v over %d hits, want the picture alone", responseItems(narrowed), len(narrowed.Hits))
	}

	typed := webtest.Decode[search.Response](t, client.Get(t, searchPath(c.shelf, url.Values{
		"q": {"harbor"}, "type[in]": {"record,folder"}, "created_at[le]": {"2999-01-01T00:00:00Z"},
	})), http.StatusOK)
	if !slices.Equal(responseItems(typed), []string{c.note}) {
		t.Errorf("type[in]=record,folder narrows to items %v, want the note alone", responseItems(typed))
	}

	output := webtest.Decode[search.Response](t, client.Get(t, searchPath(c.shelf, url.Values{"q": {"harbor"}, "source[in]": {"output", "transcript"}})), http.StatusOK)
	if len(output.Hits) == 0 {
		t.Error("source[in]=output,transcript found nothing")
	}
	for _, h := range output.Hits {
		for _, o := range h.Occurrences {
			if o.Source != "output" || o.ItemID != c.note {
				t.Errorf("source[in]=output,transcript: occurrence %+v, want the note's output alone", o)
			}
		}
	}
}

func TestSearch_RouteLexicalOnlyAnswerNamesItsReason(t *testing.T) {
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	client := integration.Start(t, integration.Options{Database: f.db}).Client()

	res := client.Get(t, searchPath(c.shelf, url.Values{"q": {"harbor shared"}}))
	r := webtest.Decode[search.Response](t, res, http.StatusOK)
	if r.Semantic.Ran || r.Semantic.Reason != search.ReasonNoEndpoint || len(r.Hits) == 0 || r.Hits[0].TextSHA256 != c.shared {
		t.Fatalf("search = semantic %+v over %d hits, want no_endpoint and the shared text first", r.Semantic, len(r.Hits))
	}
	for _, h := range r.Hits {
		if h.Ranks.Semantic != nil || h.Ranks.Lexical == nil {
			t.Errorf("hit %s ranks %+v, want a lexical rank alone", h.TextSHA256, h.Ranks)
		}
	}
	if !strings.Contains(string(res.Body), `"semantic":{"ran":false,"reason":"no_endpoint"}`) {
		t.Errorf("body = %s, want the semantic status naming no_endpoint", res.Body)
	}
}

func TestSearch_RouteLexicalOnlyWhenTheQueryCannotBeEmbedded(t *testing.T) {
	f := newSearchFixture(t, nil)
	c := seedCorpus(t, f)
	replying := func(reply aitest.Reply) string {
		return aitest.Serve(t, aitest.Routes{
			Embeddings: func(context.Context, aitest.EmbeddingRequest) aitest.Reply { return reply },
		}).URL()
	}
	stalled := aitest.Serve(t, aitest.Routes{
		Embeddings: func(ctx context.Context, _ aitest.EmbeddingRequest) aitest.Reply {
			<-ctx.Done()
			return aitest.ErrorReply{}
		},
	})
	nan := vectorOf(1024, 8)
	nan[3] = float32(math.NaN())
	cases := []struct {
		name    string
		baseURL string
		timeout string
		want    search.Reason
	}{
		{"an error answer", replying(aitest.ErrorReply{Status: 500, Message: "the model is loading"}), "5s", search.ReasonEndpointError},
		{"a vector holding a NaN", replying(aitest.EmbeddingsReply{Vectors: [][]float32{nan}}), "5s", search.ReasonEndpointError},
		{"a vector of the wrong dimensions", replying(aitest.EmbeddingsReply{Vectors: [][]float32{vectorOf(768, 8)}}), "5s", search.ReasonDimensionMismatch},
		{"an unreachable endpoint", "http://" + net.JoinHostPort("127.0.0.1", strconv.Itoa(processtest.FreePort(t))) + "/v1", "5s", search.ReasonEndpointUnreachable},
		{"an endpoint answering after the timeout", stalled.URL(), "200ms", search.ReasonEndpointUnreachable},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s := integration.Start(t, integration.Options{Database: f.db, Env: []string{
				"MIKOSHI_EMBEDDING_BASE_URL=" + tc.baseURL,
				"MIKOSHI_EMBEDDING_MODEL=" + embeddingModel,
				"MIKOSHI_EMBEDDING_TOKEN=" + embeddingToken,
				"MIKOSHI_EMBEDDING_TIMEOUT=" + tc.timeout,
			}})
			const text = "harbor shared"
			r := webtest.Decode[search.Response](t, s.Client().Get(t, searchPath(c.shelf, url.Values{"q": {text}})), http.StatusOK)
			if r.Semantic.Ran || r.Semantic.Reason != tc.want || len(r.Hits) == 0 || r.Hits[0].TextSHA256 != c.shared {
				t.Errorf("search = semantic %+v over %d hits, want %q and the shared text first", r.Semantic, len(r.Hits), tc.want)
			}
			for _, h := range r.Hits {
				if h.Ranks.Semantic != nil || h.Ranks.Lexical == nil {
					t.Errorf("hit %s ranks %+v, want a lexical rank alone", h.TextSHA256, h.Ranks)
				}
			}
			var record string
			s.Await(t, "the lexical-only record", func() bool {
				for line := range strings.Lines(s.Output()) {
					if strings.Contains(line, "search ranked lexically only") {
						record = line
						return true
					}
				}
				return false
			})
			if !strings.Contains(record, "level=WARN") || !strings.Contains(record, "reason="+string(tc.want)) {
				t.Errorf("record = %q, want a WARN record naming %s", record, tc.want)
			}
			if strings.Contains(record, embeddingToken) || strings.Contains(record, "harbor") {
				t.Errorf("record = %q, want neither the token nor the query", record)
			}
		})
	}
}

func TestSearch_RouteRefusals(t *testing.T) {
	f := newSearchFixture(t, nil)
	shelf := f.context(t, "shelf", f.item(t, "record", "text", "note"))
	client := integration.Start(t, integration.Options{Database: f.db}).Client()

	cases := []struct {
		name   string
		params url.Values
	}{
		{"no query", url.Values{}},
		{"an empty query", url.Values{"q": {""}}},
		{"a blank query", url.Values{"q": {"  "}}},
		{"two queries", url.Values{"q": {"a", "b"}}},
		{"a query with an operator", url.Values{"q[eq]": {"a"}}},
		{"a filter the search does not take", url.Values{"q": {"a"}, "name[eq]": {"n"}}},
		{"an unknown operator", url.Values{"q": {"a"}, "type[about]": {"record"}}},
		{"a filter with no operator", url.Values{"q": {"a"}, "type": {"record"}}},
		{"an unknown operator on the source filter", url.Values{"q": {"a"}, "source[like]": {"out%"}}},
		{"an unknown source kind", url.Values{"q": {"a"}, "source[eq]": {"summary"}}},
		{"a wrongly typed value", url.Values{"q": {"a"}, "duration[gt]": {"long"}}},
		{"a wrongly typed time", url.Values{"q": {"a"}, "created_at[ge]": {"the day before"}}},
		{"two values for one operand", url.Values{"q": {"a"}, "route[eq]": {"text", "vision"}}},
		{"a size of zero", url.Values{"q": {"a"}, "size": {"0"}}},
		{"a size above the maximum", url.Values{"q": {"a"}, "size": {"101"}}},
		{"a size that is not a number", url.Values{"q": {"a"}, "size": {"ten"}}},
		{"a page", url.Values{"q": {"a"}, "page": {"2"}}},
		{"a cursor", url.Values{"q": {"a"}, "cursor": {"next"}}},
		{"a sort", url.Values{"q": {"a"}, "sort": {"score"}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if p := client.Get(t, searchPath(shelf, tc.params)).Problem(t, http.StatusBadRequest); p.Detail == "" {
				t.Error("the problem carries no detail naming the refusal")
			}
		})
	}

	t.Run("a malformed context id", func(t *testing.T) {
		if p := client.Get(t, searchPath("not-a-uuid", url.Values{"q": {"a"}})).Problem(t, http.StatusBadRequest); !strings.Contains(p.Detail, "not-a-uuid") {
			t.Errorf("detail = %q, want the malformed id named", p.Detail)
		}
	})
	t.Run("an unknown context", func(t *testing.T) {
		p := client.Get(t, searchPath(uuid.NewV7().String(), url.Values{"q": {"a"}})).Problem(t, http.StatusNotFound)
		if p.Detail != search.ErrContextNotFound.Error() {
			t.Errorf("detail = %q, want %q", p.Detail, search.ErrContextNotFound.Error())
		}
	})
	t.Run("a search that finds nothing answers an empty list", func(t *testing.T) {
		r := webtest.Decode[search.Response](t, client.Get(t, searchPath(shelf, url.Values{"q": {"a"}, "size": {"100"}})), http.StatusOK)
		if r.Hits == nil || len(r.Hits) != 0 {
			t.Errorf("hits = %#v, want an empty list", r.Hits)
		}
	})
}
