//go:build integration

package integration_test

import (
	"testing"
	"uuid"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"

	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

func startStale(t *testing.T) (followFixture, []messaging.Entry) {
	t.Helper()
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	entries := []messaging.Entry{f.batch(t, chunkTexts(t, 0, 2)...)}
	f.events(t, ingest.BatchCommitted.Type(), 1)
	f.cursorAt(t, entries[0].Sequence)
	return f, entries
}

func (f followFixture) set(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := f.db.Pool.ExecContext(t.Context(), query, append([]any{f.item.SHA256}, args...)...); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
}

func (f followFixture) unclaimed(t *testing.T, e messaging.Entry) {
	t.Helper()
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM messaging_inbox WHERE consumer = $1 AND id = $2", ingest.Follower, e.Event.ID); n != 0 {
		t.Errorf("inbox claims of %s's %s = %d, want none", f.job, e.Event.Type, n)
	}
}

func TestStale_AFollowWhoseRecordEndedUnderItClaimsNothingAndARetryCompletesIt(t *testing.T) {
	f, entries := startStale(t)
	f.set(t, "UPDATE ingest SET state = 'failed', error = 'ended by another follow' WHERE sha256 = $1")

	completed := f.bunrei.Completed(t, f.job, integration.ManifestOf(t, entries...))
	f.outcome(t, event.Event{ID: f.job}, "handled")

	f.unclaimed(t, completed)
	f.none(t, ingest.IngestEnded.Type())
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'failed' AND job_id = $2 AND follow_cursor = $3",
		f.item.SHA256, f.job, int64(entries[0].Sequence)); n != 1 {
		t.Errorf("failed records of job %s with the cursor at the batch = %d, want 1", f.job, n)
	}

	f.retryItem(t, f.item)
	f.awaitRecord(t, f.item, "completed", f.job, 1)
	f.events(t, ingest.Ingested.Type(), 1)
}

func TestStale_AFollowWhoseRecordNamesANewJobLeavesItAsItIs(t *testing.T) {
	f, _ := startStale(t)
	resubmitted := uuid.NewV7().String()
	f.set(t, "UPDATE ingest SET state = 'pending', job_id = $2, follow_cursor = 0, follow_created = NULL WHERE sha256 = $1", resubmitted)

	failed := f.bunrei.Failed(t, f.job, 1, "the old job failed")
	f.outcome(t, event.Event{ID: f.job}, "handled")

	f.unclaimed(t, failed)
	f.none(t, ingest.IngestEnded.Type())
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'pending' AND job_id = $2 AND follow_cursor = 0 AND error IS NULL",
		f.item.SHA256, resubmitted); n != 1 {
		t.Errorf("pending records of the new job %s with the cursor at 0 = %d, want 1", resubmitted, n)
	}
}
