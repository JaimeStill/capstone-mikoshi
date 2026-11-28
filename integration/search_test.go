//go:build integration

package integration_test

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"testing"
	"uuid"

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

type searchFixture struct {
	db       *pgtest.Database
	sql      *data.Database
	contexts *contexts.Service
	items    *items.Service
	search   *search.Service
}

func newSearchFixture(t *testing.T) searchFixture {
	t.Helper()
	db := integration.Migrated(t)
	d := data.New(db.Session(), query.MustCatalog(query.Patterns()))
	events := integration.Recorder(t)
	tree := contexts.New(d, items.FilterFields(d), events)
	its := items.New(d, integration.Objects(t, bucketName()), tree, events)
	s := search.New(d, its, searchPolicy)
	if err := d.Verify(t.Context()); err != nil {
		t.Fatalf("verify the statements: %v", err)
	}
	return searchFixture{db: db, sql: d, contexts: tree, items: its, search: s}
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
	f := newSearchFixture(t)
	c := seedCorpus(t, f)
	ctx := t.Context()

	var stmts *query.Statements
	for _, e := range f.sql.Registry() {
		if e.Name == "search" {
			stmts = e.Statements
		}
	}
	if stmts == nil {
		t.Fatal("the search statements are not registered")
	}
	bind := func(st query.Statement, args map[string]any) []any {
		out := make([]any, 0, len(st.Params()))
		for _, p := range st.Params() {
			out = append(out, args[p])
		}
		return out
	}
	scope := []string{digest("note"), digest("picture")}
	args := map[string]any{
		"vector":         vectorLiteral(1024, 8),
		"items":          scope,
		"kinds":          search.SourceKinds(),
		"candidates":     searchPolicy.Candidates,
		"ef_search":      strconv.Itoa(searchPolicy.EFSearch),
		"iterative_scan": searchPolicy.IterativeScan,
	}

	tx, err := f.db.Pool.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback() }()
	settings := stmts.Statement("scan_settings")
	if _, err := tx.ExecContext(ctx, settings.Text(), bind(settings, args)...); err != nil {
		t.Fatalf("scan settings: %v", err)
	}
	nearest := stmts.Statement("nearest_space_1")
	rows, err := tx.QueryContext(ctx, "EXPLAIN "+nearest.Text(), bind(nearest, args)...)
	if err != nil {
		t.Fatalf("EXPLAIN the nearest-neighbour statement: %v", err)
	}
	var plan []string
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatalf("read the plan: %v", err)
		}
		plan = append(plan, line)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("EXPLAIN the nearest-neighbour statement: %v", err)
	}
	_ = rows.Close()
	if got := strings.Join(plan, "\n"); !strings.Contains(got, "Index Scan using "+spaceOneIndex+" ") {
		t.Errorf("plan of the nearest-neighbour statement does not scan %s:\n%s", spaceOneIndex, got)
	}

	r, err := f.search.Search(ctx, search.Request{Context: c.shelf, Query: "harbor", Vector: vectorOf(1024, 8), Size: searchPolicy.MaxSize})
	if err != nil {
		t.Fatal(err)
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
		Context: c.shelf, Query: "harbor", Vector: vectorOf(1024, 8),
		Filters: []query.Filter{{Field: "route", Op: query.OpEq, Value: "vision"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(narrowed.Hits) == 0 || !slices.Equal(occurrenceItems(narrowed), []string{c.picture}) {
		t.Errorf("route vision narrows to items %v over %d hits, want the picture alone", occurrenceItems(narrowed), len(narrowed.Hits))
	}
}

func sortedStrings(s ...string) []string {
	slices.Sort(s)
	return s
}

func TestSearch_HitsCarryTheirInScopeOccurrencesAndRanks(t *testing.T) {
	f := newSearchFixture(t)
	c := seedCorpus(t, f)
	ctx := t.Context()

	r, err := f.search.Search(ctx, search.Request{Context: c.shelf, Query: "harbor shared", Vector: vectorOf(1024, 8)})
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

	failed, err := f.search.Search(ctx, search.Request{Context: c.shelf, Query: "beacon", Vector: vectorOf(1024, 8)})
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(failed.Hits, func(h search.Hit) bool { return h.TextSHA256 == c.failed })
	if i < 0 || failed.Hits[i].Ranks.Lexical == nil || failed.Hits[i].Ranks.Semantic != nil {
		t.Errorf("hits = %+v, want the chunk whose embedding failed ranked lexically only", failed.Hits)
	}

	output, err := f.search.Search(ctx, search.Request{
		Context: c.shelf, Query: "harbor", Vector: vectorOf(1024, 8),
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
	if typed.Reason != search.ReasonNoVector || !slices.Equal(occurrenceItems(typed), []string{c.note}) {
		t.Errorf("type record without a vector = items %v, reason %q, want the note ranked lexically only", occurrenceItems(typed), typed.Reason)
	}
	for _, h := range typed.Hits {
		if h.Ranks.Semantic != nil {
			t.Errorf("hit %s has a semantic rank in a search given no vector", h.TextSHA256)
		}
	}

	r, err = f.search.Search(ctx, search.Request{Context: c.elsewhere, Query: "harbor shared"})
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Hits) != 1 || !slices.Equal(occurrenceItems(r), sortedStrings(c.twin, c.stranger)) {
		t.Errorf("elsewhere = %+v, want the shared text once, occurring in the twin, which shares the note's content, and the stranger", r.Hits)
	}
}

func TestSearch_ActiveSpaceAndItsAbsence(t *testing.T) {
	f := newSearchFixture(t)
	ctx := t.Context()
	shelf := f.context(t, "shelf")

	space, err := f.search.Space(ctx)
	if err != nil || space != (search.Space{ID: 1, Dimensions: 1024, Metric: "cosine", QueryPrefix: "query: "}) {
		t.Errorf("Space = %+v, %v, want space 1", space, err)
	}
	if _, err := f.search.Search(ctx, search.Request{Context: shelf, Query: "q", Vector: vectorOf(3, 1)}); !errors.Is(err, search.ErrValidation) {
		t.Errorf("a vector of 3 dimensions = %v, want ErrValidation", err)
	}

	exec(t, f.db.Pool, "UPDATE embedding_space SET active = false")
	if _, err := f.search.Space(ctx); !errors.Is(err, search.ErrNoActiveSpace) {
		t.Errorf("Space with none active = %v, want ErrNoActiveSpace", err)
	}
	r, err := f.search.Search(ctx, search.Request{Context: shelf, Query: "q", Vector: vectorOf(1024, 1)})
	if err != nil || r.Reason != search.ReasonNoActiveSpace {
		t.Errorf("search with none active = %+v, %v, want a lexical result for no active space", r, err)
	}
}

func TestSearch_Refusals(t *testing.T) {
	f := newSearchFixture(t)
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
		{"a facet the search does not take", search.Request{Context: shelf, Query: "q", Filters: []query.Filter{{Field: "name", Op: query.OpEq, Value: "n"}}}, search.ErrValidation},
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
	f := newSearchFixture(t)
	exec(t, f.db.Pool,
		"INSERT INTO embedding_space (id, capability, served_model, settings, dimensions, metric, query_prefix) VALUES (2, 'embeddings', 'other', '{}', 8, 'l2', '')")
	err := f.sql.Verify(t.Context())
	if err == nil || !strings.Contains(err.Error(), "embedding space 2 has no nearest-neighbour statement") {
		t.Errorf("Verify = %v, want space 2 named for its missing nearest-neighbour statement", err)
	}
}
