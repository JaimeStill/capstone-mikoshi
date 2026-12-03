//go:build integration

package integration_test

import (
	"strconv"
	"strings"
	"testing"

	"github.com/standards-lab/docproc/dispatch"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging"

	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

func startHandingOff(t *testing.T, queue string) followFixture {
	t.Helper()
	return startFollowing(t, "MIKOSHI_INGEST_MAX_DELIVER=1",
		"MIKOSHI_INGEST_NATS_QUEUE_STREAM=MIKOSHI_"+strings.ToUpper(queue)+"_WORK",
		"MIKOSHI_INGEST_NATS_QUEUE_SUBJECT=mikoshi-"+queue+".ingest",
		"MIKOSHI_INGEST_NATS_QUEUE_DEAD_LETTER=mikoshi-"+queue+".dead")
}

func (f followFixture) followStarted(t *testing.T) {
	t.Helper()
	processtest.WaitFor(t, "the follow's start", func() bool {
		return countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND follow_created IS NOT NULL", f.item.SHA256) == 1
	})
}

func (f followFixture) restart(t *testing.T) {
	t.Helper()
	f.s.Stop(t)
	*f.s = *integration.Start(t, f.opts)
}

func TestHandoff_DeliveriesRunOutAfterProgressHandTheFollowOffAndTheIngestCompletes(t *testing.T) {
	f := startHandingOff(t, "progressed")
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	entries := []messaging.Entry{f.batch(t, chunkTexts(t, 0, 2)...)}
	f.events(t, ingest.BatchCommitted.Type(), 1)
	f.cursorAt(t, entries[0].Sequence)

	f.restart(t)
	f.outcome(t, event.Event{ID: f.job}, "handled")
	f.state(t, "running")

	entries = append(entries, f.batch(t, chunkTexts(t, 2, 4)...))
	completed := f.bunrei.Completed(t, f.job, integration.ManifestOf(t, entries...))

	ingested := f.events(t, ingest.Ingested.Type(), 1)[0]
	if ingested.Extensions["causationid"] != completed.Event.ID {
		t.Errorf("ingested's causationid = %q, want the completed %s", ingested.Extensions["causationid"], completed.Event.ID)
	}
	f.outcome(t, event.Event{ID: f.job + "@" + strconv.FormatUint(entries[0].Sequence, 10)}, "handled")
	f.none(t, ingest.IngestEnded.Type())
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 4, embeddings: 4, headers: 2}); got != want {
		t.Errorf("rows = %+v, want an uninterrupted run's %+v", got, want)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'completed' AND error IS NULL AND follow_cursor = $2",
		f.item.SHA256, int64(completed.Sequence)); n != 1 {
		t.Errorf("completed records with the cursor at the completed event = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "completed" {
		t.Errorf("read ingest = %q, want completed", got.Ingest)
	}
}

func TestHandoff_DeliveriesRunOutWithNoProgressFailTheIngest(t *testing.T) {
	f := startHandingOff(t, "stalled")
	f.followStarted(t)

	f.restart(t)

	ended := f.events(t, ingest.IngestEnded.Type(), 1)[0]
	data := endedData(t, ended)
	if data.Outcome != ingest.StateFailed || data.Job != f.job || data.Error != "the follow failed its final attempt" ||
		ended.Extensions["causationid"] != f.job {
		t.Errorf("ingest.ended = %+v, causationid %q, want failed on the final attempt, caused by the follow job %s",
			data, ended.Extensions["causationid"], f.job)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'failed' AND follow_cursor = 0",
		f.item.SHA256); n != 1 {
		t.Errorf("failed records with the cursor where it started = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "failed" {
		t.Errorf("read ingest = %q, want failed", got.Ingest)
	}
}

func TestHandoff_AnErroredDeadLetterAfterProgressFailsTheIngest(t *testing.T) {
	f := startHandingOff(t, "errored")
	f.bunrei.FailOutputs()
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	batch := f.batch(t, chunkTexts(t, 0, 2)...)
	f.events(t, ingest.BatchCommitted.Type(), 1)
	f.bunrei.Output(t, f.job, "/", dispatch.MediaMediaMetadata, mediaMetadata(t, mediaSeconds))

	ended := f.events(t, ingest.IngestEnded.Type(), 1)[0]
	data := endedData(t, ended)
	if data.Outcome != ingest.StateFailed || data.Job != f.job || !strings.Contains(data.Error, "final attempt, 1:") ||
		ended.Extensions["causationid"] != f.job {
		t.Errorf("ingest.ended = %+v, causationid %q, want failed with the last error, caused by the follow job %s",
			data, ended.Extensions["causationid"], f.job)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'failed' AND error LIKE '%500%' AND follow_cursor = $2",
		f.item.SHA256, int64(batch.Sequence)); n != 1 {
		t.Errorf("failed records with the last error, the cursor at the batch = %d, want 1", n)
	}
	if got := f.read(t, f.item.ID); got.Ingest != "failed" {
		t.Errorf("read ingest = %q, want failed", got.Ingest)
	}
}
