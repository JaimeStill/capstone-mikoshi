//go:build integration

package integration_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/docinfer"
	"github.com/standards-lab/docinfer/chunk"
	"github.com/standards-lab/docproc/dispatch"
	"github.com/standards-lab/go-ai/aitest"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-web-sdk/webtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

type followFixture struct {
	ingestFixture
	opts    integration.Options
	content *integration.Stream
	item    items.Item
	job     string
}

func startFollowing(t *testing.T, env ...string) followFixture {
	t.Helper()
	opts := integration.Options{Database: integration.Database(t), Env: env}
	f := followFixture{ingestFixture: startIngesting(t, opts), opts: opts}
	f.opts.Env = append(f.opts.Env, f.bunrei.Env())
	f.content = integration.Subscribe(t, ingest.BatchCommitted.Type(), ingest.Ingested.Type(), ingest.IngestEnded.Type())
	f.item = f.postRecord(t, "followed.json", `{"followed":"`+t.Name()+`"}`)
	f.handled(t, f.item)
	f.job = f.submissions(t, 1)[0].Job
	return f
}

func (f followFixture) batch(t *testing.T, texts ...string) messaging.Entry {
	t.Helper()
	return f.bunrei.Batch(t, f.job, batchOf(f.item.SHA256, texts...))
}

func (f followFixture) events(t *testing.T, typ string, n int) []event.Event {
	t.Helper()
	var got []event.Event
	processtest.WaitFor(t, fmt.Sprintf("%d %s about %s", n, typ, f.item.SHA256), func() bool {
		got = got[:0]
		for _, e := range f.content.Received() {
			if e.Type == typ && e.Subject == f.item.SHA256 {
				got = append(got, e)
			}
		}
		return len(got) >= n
	})
	if len(got) != n {
		t.Fatalf("%s about %s = %d, want %d", typ, f.item.SHA256, len(got), n)
	}
	return got
}

func (f followFixture) cursorAt(t *testing.T, seq uint64) {
	t.Helper()
	processtest.WaitFor(t, fmt.Sprintf("the follow's cursor at %d", seq), func() bool {
		return countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND follow_cursor >= $2", f.item.SHA256, int64(seq)) == 1
	})
}

type contentRows struct {
	occurrences, sources, chunks, embeddings, headers int
}

func (f followFixture) rows(t *testing.T) contentRows {
	t.Helper()
	sha := f.item.SHA256
	texts := "SELECT text_sha256 FROM source WHERE input_sha256 = $1"
	return contentRows{
		occurrences: countRows(t, f.db, "SELECT COUNT(*) FROM source_occurrence WHERE input_sha256 = $1", sha),
		sources:     countRows(t, f.db, "SELECT COUNT(*) FROM source WHERE input_sha256 = $1", sha),
		chunks:      countRows(t, f.db, "SELECT COUNT(*) FROM chunk WHERE source_text_sha256 IN ("+texts+")", sha),
		embeddings: countRows(t, f.db, "SELECT COUNT(*) FROM embedding WHERE space = 1 AND chunk_text_sha256 IN "+
			"(SELECT text_sha256 FROM chunk WHERE source_text_sha256 IN ("+texts+"))", sha),
		headers: countRows(t, f.db, "SELECT COUNT(*) FROM ingest_batch WHERE sha256 = $1", sha),
	}
}

func batchOf(input string, texts ...string) docinfer.Batch {
	source := "the source text of " + input
	b := docinfer.Batch{
		Parts: []dispatch.Part{
			{ID: "/", SHA256: input, ContentType: dispatch.ContentType{Stored: "application/json"}},
			{ID: "/attachment", SHA256: hexDigest([]byte("attachment of " + input)), Parent: "/", Depth: 1, Where: "attachment"},
		},
		Sources: []docinfer.Source{
			{Kind: "output", Part: 0, Output: &dispatch.Output{Kind: dispatch.TextOutput, SHA256: hexDigest([]byte(source))},
				Stage: &dispatch.Identity{Name: "text", Version: "1", Config: hexDigest([]byte("text config"))}},
			{Kind: "metadata", Part: 1, SHA256: hexDigest([]byte("metadata of " + input))},
		},
	}
	for _, text := range texts {
		index := chunkIndex(text)
		b.Chunks = append(b.Chunks, docinfer.Chunk{
			Digest: hexDigest([]byte(text)),
			Text:   text, Span: chunk.Span{Start: 10 * index, End: 10*index + len(text)},
			Index:  index,
			Source: index % 2,
			Vector: integration.EncodeVector(vectorOf(1024, float64(index+1))),
		})
	}
	return b
}

func chunkIndex(text string) int {
	var n int
	_, _ = fmt.Sscanf(text, "chunk %d", &n)
	return n
}

func chunkTexts(t *testing.T, from, to int) []string {
	var out []string
	for i := from; i < to; i++ {
		out = append(out, fmt.Sprintf("chunk %d of %s", i, t.Name()))
	}
	return out
}

func causes(events []event.Event) []string {
	var out []string
	for _, e := range events {
		out = append(out, e.Extensions["causationid"])
	}
	return out
}

func ids(entries ...messaging.Entry) []string {
	var out []string
	for _, e := range entries {
		out = append(out, e.Event.ID)
	}
	return out
}

func TestFollow_StartedAndBatchesCommitTheirRowsAndOneEventEach(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	first := f.batch(t, chunkTexts(t, 0, 2)...)
	second := f.batch(t, chunkTexts(t, 2, 4)...)

	committed := f.events(t, ingest.BatchCommitted.Type(), 2)
	if got, want := causes(committed), ids(first, second); !slices.Equal(got, want) {
		t.Errorf("causationids = %v, want the batch events' ids %v in order", got, want)
	}
	for i, e := range committed {
		var data ingest.BatchCommittedData
		if err := json.Unmarshal(e.Data, &data); err != nil {
			t.Fatal(err)
		}
		entry := []messaging.Entry{first, second}[i]
		want := ingest.BatchCommittedData{
			SHA256: f.item.SHA256, Profile: integration.BunreiProfile, Job: f.job,
			Sequence: uint64(i + 2), Digest: entry.Event.Extensions[client.ExtBatchDigest], Chunks: 2,
		}
		if data != want || e.Extensions["correlationid"] != f.job {
			t.Errorf("batch.committed %d = %+v, correlationid %q, want %+v under the job's correlation", i, data, e.Extensions["correlationid"], want)
		}
	}

	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 4, embeddings: 4, headers: 2}); got != want {
		t.Errorf("rows = %+v, want %+v", got, want)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'running' AND space = 1 AND follow_cursor = $2 "+
		"AND chunker = (SELECT id FROM chunker WHERE model = 'intfloat/multilingual-e5-large')", f.item.SHA256, int64(second.Sequence)); n != 1 {
		t.Errorf("running records on space 1 and the registered chunker, the cursor at the last batch = %d, want 1", n)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM source_occurrence WHERE input_sha256 = $1 AND "+
		"((part_id = '/' AND parent IS NULL AND where_found IS NULL AND depth = 0) OR (part_id = '/attachment' AND parent = '/' AND where_found = 'attachment' AND depth = 1))",
		f.item.SHA256); n != 2 {
		t.Errorf("occurrences with docproc's empty parent and where as NULL = %d, want 2", n)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM source WHERE input_sha256 = $1 AND "+
		"((kind = 'output' AND stage_name = 'text' AND stage_version = '1' AND stage_config IS NOT NULL) OR "+
		"(kind = 'metadata' AND stage_name IS NULL AND stage_version IS NULL AND stage_config IS NULL))", f.item.SHA256); n != 2 {
		t.Errorf("sources with the stage all or none = %d, want 2", n)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM embedding WHERE space = 1 AND error IS NULL AND vector_dims(embedding) = 1024 AND chunk_text_sha256 = $1",
		hexDigest([]byte(chunkTexts(t, 0, 1)[0]))); n != 1 {
		t.Errorf("the first chunk's vectors in space 1 = %d, want 1", n)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest_batch WHERE job_id = $1 AND sequence = $2 AND digest = $3 AND chunks = 2",
		f.job, 3, second.Event.Extensions[client.ExtBatchDigest]); n != 1 {
		t.Errorf("the second batch's header = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "running" {
		t.Errorf("read ingest = %q, want running", got.Ingest)
	}
}

func TestFollow_ARedeliveredBatchAddsNothing(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	first := f.batch(t, chunkTexts(t, 0, 2)...)
	f.events(t, ingest.BatchCommitted.Type(), 1)
	before := f.rows(t)

	f.cursorAt(t, f.bunrei.Redeliver(t, f.job, first.Event))
	second := f.batch(t, chunkTexts(t, 2, 4)...)

	committed := f.events(t, ingest.BatchCommitted.Type(), 2)
	if got, want := causes(committed), ids(first, second); !slices.Equal(got, want) {
		t.Errorf("causationids = %v, want one per batch event %v", got, want)
	}
	if before != (contentRows{occurrences: 2, sources: 2, chunks: 2, embeddings: 2, headers: 1}) {
		t.Errorf("rows after the first batch = %+v", before)
	}
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 4, embeddings: 4, headers: 2}); got != want {
		t.Errorf("rows = %+v, want the redelivery to add none: %+v", got, want)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM messaging_inbox WHERE consumer = $1 AND id = $2", ingest.Follower, first.Event.ID); n != 1 {
		t.Errorf("inbox claims of the batch = %d, want 1", n)
	}
}

func TestFollow_AReplayedAttemptAddsNoRows(t *testing.T) {
	f := startFollowing(t)
	texts := chunkTexts(t, 0, 2)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	first := f.batch(t, texts...)
	f.bunrei.Append(t, f.job, client.TypeAttemptFailed, client.AttemptFailed{Attempt: 1, Error: "the replica stopped"}, nil)
	f.bunrei.Started(t, f.job, 2, integration.StandardProfile())
	replay := f.batch(t, texts...)

	committed := f.events(t, ingest.BatchCommitted.Type(), 2)
	if got, want := causes(committed), ids(first, replay); !slices.Equal(got, want) {
		t.Errorf("causationids = %v, want %v", got, want)
	}
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 2, embeddings: 2, headers: 2}); got != want {
		t.Errorf("rows = %+v, want the replay's header alone added: %+v", got, want)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest_batch WHERE job_id = $1 AND sequence IN (2, 5)", f.job); n != 2 {
		t.Errorf("headers of both attempts' batches = %d, want 2", n)
	}
}

func TestFollow_AFollowerStoppedMidJobResumesFromItsCursor(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	entries := []messaging.Entry{f.batch(t, chunkTexts(t, 0, 2)...), f.batch(t, chunkTexts(t, 2, 4)...)}
	f.events(t, ingest.BatchCommitted.Type(), 2)

	f.s.Stop(t)
	entries = append(entries, f.batch(t, chunkTexts(t, 4, 6)...), f.batch(t, chunkTexts(t, 6, 8)...))
	*f.s = *integration.Start(t, f.opts)

	committed := f.events(t, ingest.BatchCommitted.Type(), 4)
	if got, want := causes(committed), ids(entries...); !slices.Equal(got, want) {
		t.Errorf("causationids = %v, want each batch's once, in order: %v", got, want)
	}
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 8, embeddings: 8, headers: 4}); got != want {
		t.Errorf("rows = %+v, want an uninterrupted run's %+v", got, want)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'running' AND follow_cursor = $2",
		f.item.SHA256, int64(entries[3].Sequence)); n != 1 {
		t.Errorf("running records with the cursor at the last batch = %d, want 1", n)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM messaging_inbox WHERE consumer = $1", ingest.Follower); n != 5 {
		t.Errorf("inbox claims = %d, want the started and the four batches once each", n)
	}
}

func TestFollow_AFollowerKilledMidJobIsReplacedAndEndsAsAnUninterruptedRun(t *testing.T) {
	f := startFollowing(t, "MIKOSHI_INGEST_ACK_WAIT=2s", "MIKOSHI_INGEST_NATS_QUEUE_STREAM=MIKOSHI_KILLED_WORK",
		"MIKOSHI_INGEST_NATS_QUEUE_SUBJECT=mikoshi-killed.ingest", "MIKOSHI_INGEST_NATS_QUEUE_DEAD_LETTER=mikoshi-killed.dead")
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	entries := []messaging.Entry{f.batch(t, chunkTexts(t, 0, 2)...), f.batch(t, chunkTexts(t, 2, 4)...)}
	f.events(t, ingest.BatchCommitted.Type(), 2)

	f.s.Kill(t)
	entries = append(entries, f.batch(t, chunkTexts(t, 4, 6)...), f.batch(t, chunkTexts(t, 6, 8)...))
	completed := f.bunrei.Completed(t, f.job, integration.ManifestOf(t, entries...))
	*f.s = *integration.Start(t, f.opts)

	ingested := f.events(t, ingest.Ingested.Type(), 1)[0]
	if ingested.Extensions["causationid"] != completed.Event.ID {
		t.Errorf("ingested's causationid = %q, want the completed %s", ingested.Extensions["causationid"], completed.Event.ID)
	}
	committed := f.events(t, ingest.BatchCommitted.Type(), 4)
	if got, want := causes(committed), ids(entries...); !slices.Equal(got, want) {
		t.Errorf("causationids = %v, want each batch's once, in order: %v", got, want)
	}
	f.none(t, ingest.IngestEnded.Type())
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 8, embeddings: 8, headers: 4}); got != want {
		t.Errorf("rows = %+v, want an uninterrupted run's %+v", got, want)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'completed' AND error IS NULL AND follow_cursor = $2",
		f.item.SHA256, int64(completed.Sequence)); n != 1 {
		t.Errorf("completed records with the cursor at the completed event = %d, want 1", n)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM messaging_inbox WHERE consumer = $1", ingest.Follower); n != 6 {
		t.Errorf("inbox claims = %d, want the started, the four batches, and the completed once each", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "completed" {
		t.Errorf("read ingest = %q, want completed", got.Ingest)
	}
}

func TestFollow_AnEmbeddingErrorIsStoredAndALaterVectorReplacesIt(t *testing.T) {
	f := startFollowing(t)
	texts := chunkTexts(t, 0, 2)
	digest := hexDigest([]byte(texts[0]))
	failing := batchOf(f.item.SHA256, texts...)
	failing.Chunks[0].Vector, failing.Chunks[0].Error = "", "the embedding endpoint refused the input"
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.bunrei.Batch(t, f.job, failing)
	f.events(t, ingest.BatchCommitted.Type(), 1)

	if n := countRows(t, f.db, "SELECT COUNT(*) FROM embedding WHERE space = 1 AND chunk_text_sha256 = $1 AND embedding IS NULL AND error = $2",
		digest, failing.Chunks[0].Error); n != 1 {
		t.Errorf("error rows of the first chunk = %d, want 1", n)
	}
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 2, embeddings: 2, headers: 1}); got != want {
		t.Errorf("rows = %+v, want %+v", got, want)
	}

	f.batch(t, texts[0])
	f.events(t, ingest.BatchCommitted.Type(), 2)

	if n := countRows(t, f.db, "SELECT COUNT(*) FROM embedding WHERE space = 1 AND chunk_text_sha256 = $1", digest); n != 1 {
		t.Errorf("embeddings of the first chunk = %d, want 1", n)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM embedding WHERE space = 1 AND chunk_text_sha256 = $1 AND error IS NULL AND vector_dims(embedding) = 1024",
		digest); n != 1 {
		t.Errorf("vector rows of the first chunk = %d, want the error replaced", n)
	}
}

func TestFollow_AnUnregisteredSpaceFailsTheIngestAndCancelsTheJob(t *testing.T) {
	f := startFollowing(t)
	profile := integration.StandardProfile()
	profile.Embeddings.Model = "unregistered-model"
	started := f.bunrei.Started(t, f.job, 1, profile)
	f.batch(t, chunkTexts(t, 0, 2)...)

	ended := f.events(t, ingest.IngestEnded.Type(), 1)[0]
	var data ingest.IngestEndedData
	if err := json.Unmarshal(ended.Data, &data); err != nil {
		t.Fatal(err)
	}
	if data.Outcome != ingest.StateFailed || data.Job != f.job || data.Error == "" || ended.Extensions["causationid"] != started.Event.ID {
		t.Errorf("ingest.ended = %+v, causationid %q, want failed with its reason, caused by the started %s", data, ended.Extensions["causationid"], started.Event.ID)
	}
	if got := f.bunrei.CancelRequests(); !slices.Equal(got, []string{f.job}) {
		t.Errorf("cancelled = %v, want the job", got)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'failed' AND error LIKE '%unregistered-model%' AND space IS NULL",
		f.item.SHA256); n != 1 {
		t.Errorf("failed records naming the profile's model = %d, want 1", n)
	}
	if got := f.rows(t); got != (contentRows{}) {
		t.Errorf("rows = %+v, want no batch written", got)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "failed" {
		t.Errorf("read ingest = %q, want failed", got.Ingest)
	}
}

func TestFollow_AJobStreamRecreatedMidJobFailsTheIngestNamingTheStream(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.batch(t, chunkTexts(t, 0, 2)...)
	f.events(t, ingest.BatchCommitted.Type(), 1)

	integration.RecreateJobStream(t)

	ended := f.events(t, ingest.IngestEnded.Type(), 1)[0]
	var data ingest.IngestEndedData
	if err := json.Unmarshal(ended.Data, &data); err != nil {
		t.Fatal(err)
	}
	if data.Outcome != ingest.StateFailed || data.Job != f.job ||
		!strings.Contains(data.Error, integration.JobStream) || !strings.Contains(data.Error, "deleted or recreated") {
		t.Errorf("ingest.ended = %+v, want failed naming the recreated %s", data, integration.JobStream)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'failed' AND error = $2 AND follow_created IS NOT NULL",
		f.item.SHA256, data.Error); n != 1 {
		t.Errorf("failed records keeping the recreated stream's error = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "failed" {
		t.Errorf("read ingest = %q, want failed", got.Ingest)
	}
}

func TestFollow_ContentDeletedMidJobCancelsTheIngest(t *testing.T) {
	f := startFollowing(t, "MIKOSHI_SWEEP_ORPHAN_BLOBS_STALE_AGE=1ms", "MIKOSHI_SWEEP_ORPHAN_BLOBS_INTERVAL=200ms")
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.batch(t, chunkTexts(t, 0, 2)...)
	f.events(t, ingest.BatchCommitted.Type(), 1)

	f.s.Client().Delete(t, "/api/items/"+f.item.ID).Expect(t, http.StatusNoContent)
	processtest.WaitFor(t, "the orphaned blob's reclamation", func() bool {
		return countRows(t, f.db, "SELECT COUNT(*) FROM blob WHERE sha256 = $1", f.item.SHA256) == 0
	})
	gone := f.batch(t, chunkTexts(t, 2, 4)...)

	ended := f.events(t, ingest.IngestEnded.Type(), 1)[0]
	var data ingest.IngestEndedData
	if err := json.Unmarshal(ended.Data, &data); err != nil {
		t.Fatal(err)
	}
	if data.Outcome != ingest.StateCancelled || ended.Extensions["causationid"] != gone.Event.ID {
		t.Errorf("ingest.ended = %+v, causationid %q, want cancelled, caused by the batch %s", data, ended.Extensions["causationid"], gone.Event.ID)
	}
	if got := f.bunrei.CancelRequests(); !slices.Equal(got, []string{f.job}) {
		t.Errorf("cancelled = %v, want the job", got)
	}
	f.events(t, ingest.BatchCommitted.Type(), 1)
	if got := f.rows(t); got != (contentRows{}) {
		t.Errorf("rows = %+v, want the reclaimed content's none and the batch's none", got)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM chunk"); n != 0 {
		t.Errorf("chunks = %d, want none written for the gone content", n)
	}
}

func TestFollow_HybridSearchFindsTheCommittedChunks(t *testing.T) {
	endpoint := aitest.Serve(t, aitest.Routes{
		Embeddings: func(context.Context, aitest.EmbeddingRequest) aitest.Reply {
			return aitest.EmbeddingsReply{Vectors: [][]float32{vectorOf(1024, 1)}}
		},
	})
	f := startFollowing(t,
		"MIKOSHI_EMBEDDING_BASE_URL="+endpoint.URL(),
		"MIKOSHI_EMBEDDING_MODEL="+embeddingModel,
		"MIKOSHI_EMBEDDING_TOKEN="+embeddingToken,
	)
	c := f.s.Client()
	shelf := createContext(t, c, explicit(contexts.Root, "followed-shelf"))
	c.Put(t, referencePath(shelf.ID, f.item.ID), nil).Expect(t, http.StatusNoContent)
	texts := []string{"chunk 0 about the lighthouse keeper", "chunk 1 about the harbour tides"}
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.batch(t, texts...)
	f.events(t, ingest.BatchCommitted.Type(), 1)

	r := webtest.Decode[search.Response](t, c.Get(t, searchPath(shelf.ID, url.Values{"q": {"lighthouse"}})), http.StatusOK)
	if !r.Semantic.Ran || len(r.Hits) == 0 {
		t.Fatalf("search = %+v, want hybrid hits", r)
	}
	top := r.Hits[0]
	if top.TextSHA256 != hexDigest([]byte(texts[0])) || top.Ranks.Lexical == nil || top.Ranks.Semantic == nil {
		t.Errorf("top hit = %+v, want the lighthouse chunk ranked lexically and semantically", top)
	}
	if got := responseItems(r); !slices.Contains(got, f.item.ID) {
		t.Errorf("occurrences name items %v, want the followed item", got)
	}
}
