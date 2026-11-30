//go:build integration

package integration_test

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/docproc/dispatch"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging"

	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

const mediaSeconds = 12.5

func mediaMetadata(t *testing.T, seconds float64) []byte {
	t.Helper()
	body, err := json.Marshal(map[string]any{"format": "mp3", "duration": seconds, "streams": []any{}})
	if err != nil {
		t.Fatal(err)
	}
	return body
}

func endedData(t *testing.T, e event.Event) ingest.IngestEndedData {
	t.Helper()
	var data ingest.IngestEndedData
	if err := json.Unmarshal(e.Data, &data); err != nil {
		t.Fatal(err)
	}
	return data
}

func (f followFixture) state(t *testing.T, state string) {
	t.Helper()
	processtest.WaitFor(t, "the ingest record "+state, func() bool {
		return countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = $2", f.item.SHA256, state) == 1
	})
}

func (f followFixture) none(t *testing.T, typ string) {
	t.Helper()
	for _, e := range f.content.Received() {
		if e.Type == typ && e.Subject == f.item.SHA256 {
			t.Errorf("received %s %+v, want none", typ, e)
		}
	}
}

func TestCompletion_AMatchingManifestCompletesTheIngest(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	batches := []messaging.Entry{f.batch(t, chunkTexts(t, 0, 2)...), f.batch(t, chunkTexts(t, 2, 4)...)}
	completed := f.bunrei.Completed(t, f.job, integration.ManifestOf(t, batches...))

	ingested := f.events(t, ingest.Ingested.Type(), 1)[0]
	var data ingest.IngestedData
	if err := json.Unmarshal(ingested.Data, &data); err != nil {
		t.Fatal(err)
	}
	want := ingest.IngestedData{SHA256: f.item.SHA256, Profile: integration.BunreiProfile, Job: f.job}
	if data != want || ingested.Extensions["causationid"] != completed.Event.ID || ingested.Extensions["correlationid"] != f.job {
		t.Errorf("ingested = %+v, causationid %q, correlationid %q, want %+v caused by the completed %s under the job's correlation",
			data, ingested.Extensions["causationid"], ingested.Extensions["correlationid"], want, completed.Event.ID)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'completed' AND error IS NULL AND follow_cursor = $2 AND duration IS NULL",
		f.item.SHA256, int64(completed.Sequence)); n != 1 {
		t.Errorf("completed records with the cursor at the completed event = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "completed" || got.Duration != nil {
		t.Errorf("read ingest = %q, duration %v, want completed with no duration", got.Ingest, got.Duration)
	}
	f.none(t, ingest.IngestEnded.Type())
}

func TestCompletion_AManifestMismatchEndsTheIngestIncompleteAndKeepsTheChunks(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	first := f.batch(t, chunkTexts(t, 0, 2)...)
	f.events(t, ingest.BatchCommitted.Type(), 1)
	lost := f.batch(t, chunkTexts(t, 2, 4)...)
	manifest := integration.ManifestOf(t, first, lost, lost)
	completed := f.bunrei.Completed(t, f.job, manifest)

	ended := f.events(t, ingest.IngestEnded.Type(), 1)[0]
	data := endedData(t, ended)
	if data.Outcome != ingest.StateIncomplete || data.Job != f.job || data.Error == "" || ended.Extensions["causationid"] != completed.Event.ID {
		t.Errorf("ingest.ended = %+v, causationid %q, want incomplete with its reason, caused by the completed %s", data, ended.Extensions["causationid"], completed.Event.ID)
	}
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 4, embeddings: 4, headers: 2}); got != want {
		t.Errorf("rows = %+v, want the committed rows kept: %+v", got, want)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'incomplete' AND error LIKE '%' || $2 || '%'",
		f.item.SHA256, manifest.Digest); n != 1 {
		t.Errorf("incomplete records naming the manifest's digest = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "incomplete" {
		t.Errorf("read ingest = %q, want incomplete", got.Ingest)
	}
	f.none(t, ingest.Ingested.Type())
}

func TestCompletion_AResumedAttemptsReplayedBatchesTallyToTheManifest(t *testing.T) {
	f := startFollowing(t)
	texts := chunkTexts(t, 0, 2)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	first := f.batch(t, texts...)
	f.bunrei.Append(t, f.job, client.TypeAttemptFailed, client.AttemptFailed{Attempt: 1, Error: "the replica stopped"}, nil)
	f.bunrei.Started(t, f.job, 2, integration.StandardProfile())
	replay := f.batch(t, texts...)
	last := f.batch(t, chunkTexts(t, 2, 4)...)
	f.bunrei.Completed(t, f.job, integration.ManifestOf(t, first, replay, last))

	f.events(t, ingest.Ingested.Type(), 1)
	f.state(t, "completed")
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 4, embeddings: 4, headers: 3}); got != want {
		t.Errorf("rows = %+v, want %+v", got, want)
	}
	f.none(t, ingest.IngestEnded.Type())
}

func TestCompletion_BunreiFailingTheJobFailsTheIngest(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.batch(t, chunkTexts(t, 0, 2)...)
	failed := f.bunrei.Failed(t, f.job, 1, "the pipeline broke")

	ended := f.events(t, ingest.IngestEnded.Type(), 1)[0]
	data := endedData(t, ended)
	want := ingest.IngestEndedData{SHA256: f.item.SHA256, Profile: integration.BunreiProfile, Job: f.job, Outcome: ingest.StateFailed, Error: "the pipeline broke"}
	if data != want || ended.Extensions["causationid"] != failed.Event.ID {
		t.Errorf("ingest.ended = %+v, causationid %q, want %+v caused by the failed %s", data, ended.Extensions["causationid"], want, failed.Event.ID)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'failed' AND error = 'the pipeline broke' AND follow_cursor = $2",
		f.item.SHA256, int64(failed.Sequence)); n != 1 {
		t.Errorf("failed records with Bunrei's error = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "failed" {
		t.Errorf("read ingest = %q, want failed", got.Ingest)
	}
	if got := f.bunrei.CancelRequests(); len(got) != 0 {
		t.Errorf("cancelled = %v, want none for a job Bunrei ended", got)
	}
}

func TestCompletion_BunreiCancellingTheJobCancelsTheIngest(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	cancelled := f.bunrei.Cancelled(t, f.job)

	ended := f.events(t, ingest.IngestEnded.Type(), 1)[0]
	data := endedData(t, ended)
	want := ingest.IngestEndedData{SHA256: f.item.SHA256, Profile: integration.BunreiProfile, Job: f.job, Outcome: ingest.StateCancelled}
	if data != want || ended.Extensions["causationid"] != cancelled.Event.ID {
		t.Errorf("ingest.ended = %+v, causationid %q, want %+v caused by the cancelled %s", data, ended.Extensions["causationid"], want, cancelled.Event.ID)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'cancelled' AND error IS NULL", f.item.SHA256); n != 1 {
		t.Errorf("cancelled records = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "cancelled" {
		t.Errorf("read ingest = %q, want cancelled", got.Ingest)
	}
}

func TestCompletion_AFollowExhaustingItsDeliveriesFailsTheIngest(t *testing.T) {
	f := startFollowing(t, "MIKOSHI_INGEST_MAX_DELIVER=2", "MIKOSHI_INGEST_BACKOFF=100ms")
	f.bunrei.FailOutputs()
	started := f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.bunrei.Output(t, f.job, "/", dispatch.MediaMediaMetadata, mediaMetadata(t, mediaSeconds))

	ended := f.events(t, ingest.IngestEnded.Type(), 1)[0]
	data := endedData(t, ended)
	if data.Outcome != ingest.StateFailed || data.Job != f.job || !strings.Contains(data.Error, "final attempt") ||
		ended.Extensions["causationid"] != f.job || ended.Extensions["correlationid"] != f.job {
		t.Errorf("ingest.ended = %+v, causationid %q, correlationid %q, want failed on the final attempt, caused by the follow job %s",
			data, ended.Extensions["causationid"], ended.Extensions["correlationid"], f.job)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'failed' AND error LIKE '%500%' AND follow_cursor = $2 AND duration IS NULL",
		f.item.SHA256, int64(started.Sequence)); n != 1 {
		t.Errorf("failed records with the last error, the cursor at the started event = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "failed" {
		t.Errorf("read ingest = %q, want failed", got.Ingest)
	}

	again := f.postRecord(t, "again.json", `{"followed":"`+t.Name()+`"}`)
	f.handled(t, again)
	if subs := f.bunrei.Submissions(); len(subs) != 1 {
		t.Errorf("submissions = %+v, want the failed ingest never resubmitted", subs)
	}
}

func TestCompletion_MediaDurationFillsEveryItemOverTheContent(t *testing.T) {
	f := startFollowing(t)
	c := f.s.Client()
	twin := f.postRecord(t, "twin.json", `{"followed":"`+t.Name()+`"}`)
	f.handled(t, twin)
	long := createContext(t, c, queryContext(contexts.Root, "long", `[{"field":"duration","op":"ge","value":10}]`))

	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.bunrei.Output(t, f.job, "/attachment", dispatch.MediaMediaMetadata, mediaMetadata(t, 99))
	f.bunrei.Output(t, f.job, "/", dispatch.MediaPictureMetadata, []byte(`{}`))
	output := f.bunrei.Output(t, f.job, "/", dispatch.MediaMediaMetadata, mediaMetadata(t, mediaSeconds))
	batch := f.batch(t, chunkTexts(t, 0, 2)...)
	f.cursorAt(t, batch.Sequence)

	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'running' AND duration = $2", f.item.SHA256, mediaSeconds); n != 1 {
		t.Errorf("running records holding the input part's duration = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Duration != nil {
		t.Errorf("read duration = %v before completion, want none", *got.Duration)
	}
	if got := covered(t, c, long.ID); slices.Contains(got, f.item.ID) {
		t.Errorf("the long context covers %v before completion, want not the item", got)
	}

	f.bunrei.Completed(t, f.job, integration.ManifestOf(t, batch))
	ingested := f.events(t, ingest.Ingested.Type(), 1)[0]
	var data ingest.IngestedData
	if err := json.Unmarshal(ingested.Data, &data); err != nil {
		t.Fatal(err)
	}
	if data.Duration == nil || *data.Duration != mediaSeconds {
		t.Errorf("ingested = %+v, want the duration %v", data, mediaSeconds)
	}
	if output.Sequence >= batch.Sequence {
		t.Fatalf("the output at %d is not before the batch at %d", output.Sequence, batch.Sequence)
	}
	for _, item := range []items.Item{f.item, twin} {
		if got := f.read(t, item.ID); got.Duration == nil || *got.Duration != mediaSeconds || got.Ingest != "completed" {
			t.Errorf("%s reads duration %v, ingest %q, want %v completed", item.Name, got.Duration, got.Ingest, mediaSeconds)
		}
	}
	if got := covered(t, c, long.ID); !slices.Contains(got, f.item.ID) || !slices.Contains(got, twin.ID) {
		t.Errorf("the long context covers %v, want both items over the content", got)
	}

	later := f.postRecord(t, "later.json", `{"followed":"`+t.Name()+`"}`)
	if later.Duration == nil || *later.Duration != mediaSeconds {
		t.Errorf("the later item's create returns duration %v, want %v", later.Duration, mediaSeconds)
	}
	created := f.handled(t, later)
	if subs := f.bunrei.Submissions(); len(subs) != 1 {
		t.Errorf("submissions = %+v, want the completed content's first alone", subs)
	}
	var item items.ItemData
	if err := json.Unmarshal(created.Data, &item); err != nil {
		t.Fatal(err)
	}
	if item.Duration == nil || *item.Duration != mediaSeconds {
		t.Errorf("the later item's item.created carries duration %v, want %v", item.Duration, mediaSeconds)
	}
	if got := f.read(t, later.ID); got.Duration == nil || *got.Duration != mediaSeconds {
		t.Errorf("the later item reads duration %v, want %v", got.Duration, mediaSeconds)
	}
}
