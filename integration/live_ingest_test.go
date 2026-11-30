//go:build integration

package integration_test

import (
	"encoding/json"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/postgres/pgtest"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

var vectorLiterals = regexp.MustCompile(`'\[[^\]]*\]'`)

const (
	liveBound       = 240 * processtest.Failsafe
	liveUploadChunk = 4 << 20
)

func liveSetting(t *testing.T, name string) string {
	t.Helper()
	v := os.Getenv(name)
	if v == "" {
		t.Fatalf("%s is not set; the live ingest test needs it beside %s", name, integration.BunreiEnv)
	}
	return v
}

func awaitIngests(t *testing.T, s *integration.Service, loaded ...items.Item) map[string]string {
	t.Helper()
	ended := map[string]string{}
	deadline := time.Now().Add(liveBound)
	for len(ended) < len(loaded) {
		for _, it := range loaded {
			if _, ok := ended[it.ID]; ok {
				continue
			}
			read := webtest.Decode[items.Item](t, s.Client().Get(t, "/api/items/"+it.ID), http.StatusOK)
			if read.Ingest != "pending" && read.Ingest != "running" {
				ended[it.ID] = read.Ingest
				t.Logf("ingest of %s ended %s (%d of %d)", it.Name, read.Ingest, len(ended), len(loaded))
			}
		}
		if len(ended) == len(loaded) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d of %d ingests ended within %s:\n%s", len(ended), len(loaded), liveBound, s.Output())
		}
		time.Sleep(2 * time.Second)
	}
	return ended
}

func loadFile(t *testing.T, s *integration.Service, path string) items.Item {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	name := filepath.Base(path)
	if filepath.Ext(name) == ".json" {
		return webtest.Decode[items.Item](t, s.Client().Post(t, "/api/items", json.RawMessage(content), recordName(name)), http.StatusCreated)
	}
	mediaType, _, _ := mime.ParseMediaType(mime.TypeByExtension(filepath.Ext(name)))
	if mediaType == "" {
		mediaType = "application/octet-stream"
	}
	return uploadFile(t, s, nil, liveUploadChunk, name, mediaType, content)
}

func defaultSearchDepth(t *testing.T) search.Options {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "config.json"))
	if err != nil {
		t.Fatalf("read the base configuration: %v", err)
	}
	var cfg struct {
		Search struct {
			Candidates    int    `json:"candidates"`
			EFSearch      int    `json:"ef_search"`
			IterativeScan string `json:"iterative_scan"`
		} `json:"search"`
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		t.Fatalf("decode the base configuration: %v", err)
	}
	return search.Options{Candidates: cfg.Search.Candidates, EFSearch: cfg.Search.EFSearch, IterativeScan: cfg.Search.IterativeScan}
}

func historyScan(t *testing.T) (reset uint64, scanned int) {
	t.Helper()
	b := integration.Broker(t)
	for e, err := range b.Scan(t.Context(), messaging.ScanOptions{Types: []string{"mikoshi.database.reset"}, HeadersOnly: true}) {
		if err != nil {
			t.Fatalf("scan the event stream: %v", err)
		}
		reset = e.Sequence
	}
	for _, err := range b.Scan(t.Context(), messaging.ScanOptions{After: reset, HeadersOnly: true}) {
		if err != nil {
			t.Fatalf("scan the event stream: %v", err)
		}
		scanned++
	}
	return reset, scanned
}

func TestIngest_LiveBunreiLandsTheStandardProfileInSpaceOne(t *testing.T) {
	baseURL := os.Getenv(integration.BunreiEnv)
	if baseURL == "" {
		t.Skipf("%s is not set; set it to a running Bunrei's API base URL to run this test", integration.BunreiEnv)
	}
	jobs := liveSetting(t, integration.BunreiNATSEnv)
	embedding := liveSetting(t, integration.EmbeddingEnv)
	model := os.Getenv("MIKOSHI_EMBEDDING_MODEL")
	if model == "" {
		model = "embedding"
	}
	db := integration.Database(t)
	s := integration.Start(t, integration.Options{Database: db, Env: []string{
		"MIKOSHI_STORAGE_CONTAINER=" + integration.BucketName(t),
		"MIKOSHI_BUNREI_BASE_URL=" + baseURL,
		"MIKOSHI_BUNREI_NATS_URL=" + jobs,
		"MIKOSHI_EMBEDDING_BASE_URL=" + embedding,
		"MIKOSHI_EMBEDDING_MODEL=" + model,
		"MIKOSHI_EMBEDDING_TOKEN=" + os.Getenv("MIKOSHI_EMBEDDING_TOKEN"),
	}})
	c := s.Client()
	live := createContext(t, c, explicit(contexts.Root, "live"))

	marker := "live" + strconv.FormatInt(time.Now().UnixNano(), 36)
	text := "Harbor log " + marker + ".\n\n" +
		"At dawn the pilot boat left the north mole and met the freighter two miles out. " +
		"The pilot climbed the ladder in a light swell and brought her in on the flood tide.\n\n" +
		"By noon the cranes had cleared the deck cargo, and the harbor master logged the berth as free again."
	doc := uploadFile(t, s, nil, liveUploadChunk, "harbor-log.txt", "text/plain", []byte(text))
	c.Put(t, referencePath(live.ID, doc.ID), nil).Expect(t, http.StatusNoContent)
	if state := awaitIngests(t, s, doc)[doc.ID]; state != "completed" {
		t.Fatalf("the document's ingest ended %s, want completed:\n%s", state, s.Output())
	}

	if n := countRows(t, db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND profile = $2 AND space = 1", doc.SHA256, integration.BunreiProfile); n != 1 {
		t.Errorf("ingest records of the document resolved to space 1 = %d, want 1", n)
	}
	chunks := countRows(t, db, "SELECT COUNT(DISTINCT c.text_sha256) FROM chunk c JOIN source s ON s.text_sha256 = c.source_text_sha256 WHERE s.input_sha256 = $1", doc.SHA256)
	embedded := countRows(t, db, `SELECT COUNT(DISTINCT e.chunk_text_sha256) FROM embedding e
		JOIN chunk c ON c.text_sha256 = e.chunk_text_sha256 JOIN source s ON s.text_sha256 = c.source_text_sha256
		WHERE s.input_sha256 = $1 AND e.space = 1 AND e.embedding IS NOT NULL`, doc.SHA256)
	if chunks == 0 || embedded != chunks {
		t.Errorf("the document's chunk texts = %d, embedded in space 1 = %d; want every chunk text embedded", chunks, embedded)
	}

	r := webtest.Decode[search.Response](t, c.Get(t, searchPath(live.ID, url.Values{"q": {"pilot boarding a freighter at dawn"}})), http.StatusOK)
	if !r.Semantic.Ran {
		t.Errorf("semantic = %+v, want the query ranked in space 1", r.Semantic)
	}
	hit := slices.ContainsFunc(r.Hits, func(h search.Hit) bool {
		return h.Ranks.Semantic != nil && slices.ContainsFunc(h.Occurrences, func(o search.Occurrence) bool { return o.ItemID == doc.ID })
	})
	if !hit {
		t.Errorf("hits = %+v, want a semantic hit on the document", r.Hits)
	}

	if dir := os.Getenv(integration.LoadEnv); dir != "" {
		load := createContext(t, c, explicit(live.ID, "load"))
		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatalf("read the load directory: %v", err)
		}
		var loaded []items.Item
		for _, e := range entries {
			if e.IsDir() {
				continue
			}
			it := loadFile(t, s, filepath.Join(dir, e.Name()))
			c.Put(t, referencePath(load.ID, it.ID), nil).Expect(t, http.StatusNoContent)
			loaded = append(loaded, it)
		}
		ended := awaitIngests(t, s, loaded...)
		tally := map[string]int{}
		for _, state := range ended {
			tally[state]++
		}
		t.Logf("measurement: load of %d items ended %v", len(loaded), tally)
	}

	t.Logf("measurement: space 1 rows = %d", countRows(t, db, "SELECT COUNT(*) FROM embedding WHERE space = 1"))

	d := data.New(db.Session(), query.MustCatalog(query.Patterns()))
	depth := defaultSearchDepth(t)
	search.New(d, nil, nil, slog.New(slog.DiscardHandler), depth)
	var vector string
	if err := db.Pool.QueryRowContext(t.Context(), `SELECT e.embedding::text FROM embedding e
		JOIN chunk c ON c.text_sha256 = e.chunk_text_sha256 JOIN source s ON s.text_sha256 = c.source_text_sha256
		WHERE s.input_sha256 = $1 AND e.space = 1 LIMIT 1`, doc.SHA256).Scan(&vector); err != nil {
		t.Fatalf("read a vector of the document: %v", err)
	}
	plan := explainNearest(t, db, searchStatements(t, d), "EXPLAIN (ANALYZE, BUFFERS)", map[string]any{
		"vector":         vector,
		"items":          contentDigests(t, db),
		"kinds":          search.SourceKinds(),
		"candidates":     depth.Candidates,
		"ef_search":      strconv.Itoa(depth.EFSearch),
		"iterative_scan": depth.IterativeScan,
	})
	t.Logf("measurement: nearest-neighbour plan at candidates %d, ef_search %d, %s (scans %s: %t):\n%s",
		depth.Candidates, depth.EFSearch, depth.IterativeScan, spaceOneIndex, strings.Contains(plan, "Index Scan using "+spaceOneIndex+" "), vectorLiterals.ReplaceAllString(plan, "'[…]'"))

	tool := historyOf(t, db, live.ID)
	reset, scanned := historyScan(t)
	start := time.Now()
	page := readHistory(t, tool, `{}`)
	elapsed := time.Since(start)
	t.Logf("measurement: history call scanned %d stream entries after sequence %d and returned %d events in %s",
		scanned, reset, len(page.Events), elapsed)
}

func contentDigests(t *testing.T, db *pgtest.Database) []string {
	t.Helper()
	rows, err := db.Pool.QueryContext(t.Context(), "SELECT DISTINCT sha256 FROM item ORDER BY sha256")
	if err != nil {
		t.Fatalf("read the items' digests: %v", err)
	}
	defer func() { _ = rows.Close() }()
	var digests []string
	for rows.Next() {
		var d string
		if err := rows.Scan(&d); err != nil {
			t.Fatal(err)
		}
		digests = append(digests, d)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return digests
}
