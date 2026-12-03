//go:build integration

package integration_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-web-sdk/webtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

func (f ingestFixture) retryItem(t *testing.T, item items.Item) {
	t.Helper()
	webtest.Decode[ingest.RetriedData](t, f.s.Client().Post(t, retryPath(item.ID), nil), http.StatusAccepted)
}

func (f ingestFixture) awaitRecord(t *testing.T, item items.Item, state, job string, retries int) {
	t.Helper()
	processtest.WaitFor(t, "the "+state+" record of job "+job, func() bool {
		return countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND profile = $2 AND state = $3 AND job_id = $4 AND retries = $5 AND error IS NULL",
			item.SHA256, integration.BunreiProfile, state, job, retries) == 1
	})
}

func startStalled(t *testing.T, queue string) followFixture {
	t.Helper()
	f := startHandingOff(t, queue)
	f.followStarted(t)
	f.restart(t)
	if data := endedData(t, f.events(t, ingest.IngestEnded.Type(), 1)[0]); data.Outcome != ingest.StateFailed {
		t.Fatalf("ingest.ended = %+v, want the stalled follow failed", data)
	}
	return f
}

func TestResubmit_ACompletedJobIsFollowedAgainAndCompletesWithNoNewSubmission(t *testing.T) {
	f := startStalled(t, "refollowed")
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	entries := []messaging.Entry{f.batch(t, chunkTexts(t, 0, 2)...), f.batch(t, chunkTexts(t, 2, 4)...)}
	completed := f.bunrei.Completed(t, f.job, integration.ManifestOf(t, entries...))

	f.retryItem(t, f.item)

	ingested := f.events(t, ingest.Ingested.Type(), 1)[0]
	if ingested.Extensions["causationid"] != completed.Event.ID {
		t.Errorf("ingested's causationid = %q, want the completed %s", ingested.Extensions["causationid"], completed.Event.ID)
	}
	f.outcome(t, event.Event{ID: f.job + "@0/1"}, "handled")
	if got := f.bunrei.Submissions(); len(got) != 1 {
		t.Errorf("submissions = %+v, want the first alone", got)
	}
	f.awaitRecord(t, f.item, "completed", f.job, 1)
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 4, embeddings: 4, headers: 2}); got != want {
		t.Errorf("rows = %+v, want %+v", got, want)
	}
}

func TestResubmit_ARunningJobIsFollowedAgainNotResubmitted(t *testing.T) {
	f := startStalled(t, "rerunning")
	started := f.bunrei.Started(t, f.job, 1, integration.StandardProfile())

	f.retryItem(t, f.item)
	f.awaitRecord(t, f.item, "running", f.job, 1)
	f.cursorAt(t, started.Sequence)

	entries := []messaging.Entry{f.batch(t, chunkTexts(t, 0, 2)...)}
	f.bunrei.Completed(t, f.job, integration.ManifestOf(t, entries...))
	f.events(t, ingest.Ingested.Type(), 1)
	f.outcome(t, event.Event{ID: f.job + "@0/1"}, "handled")
	if got := f.bunrei.Submissions(); len(got) != 1 {
		t.Errorf("submissions = %+v, want the first alone", got)
	}
	f.awaitRecord(t, f.item, "completed", f.job, 1)
}

func TestResubmit_AFailedJobIsResubmittedUnderItsRetryAndCompletes(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.batch(t, chunkTexts(t, 0, 2)...)
	f.events(t, ingest.BatchCommitted.Type(), 1)
	f.bunrei.Failed(t, f.job, 1, "the worker crashed")
	f.events(t, ingest.IngestEnded.Type(), 1)

	f.retryItem(t, f.item)

	s := f.submissions(t, 2)[1]
	if want := ingest.SubmissionID(f.item.SHA256, integration.BunreiProfile, 1); s.Via != "submit" || s.ID != want || s.Job == "" || s.Job == f.job {
		t.Fatalf("resubmission = %+v, want a Submit under %s queuing a new job", s, want)
	}
	f.awaitRecord(t, f.item, "pending", s.Job, 1)

	f.bunrei.Started(t, s.Job, 1, integration.StandardProfile())
	replayed := f.bunrei.Batch(t, s.Job, batchOf(f.item.SHA256, chunkTexts(t, 0, 2)...))
	second := f.bunrei.Batch(t, s.Job, batchOf(f.item.SHA256, chunkTexts(t, 2, 4)...))
	f.bunrei.Completed(t, s.Job, integration.ManifestOf(t, replayed, second))

	var data ingest.IngestedData
	if err := json.Unmarshal(f.events(t, ingest.Ingested.Type(), 1)[0].Data, &data); err != nil {
		t.Fatal(err)
	}
	if data.Job != s.Job {
		t.Errorf("ingested's job = %s, want the resubmitted %s", data.Job, s.Job)
	}
	f.awaitRecord(t, f.item, "completed", s.Job, 1)
	if got, want := f.rows(t), (contentRows{occurrences: 2, sources: 2, chunks: 4, embeddings: 4, headers: 3}); got != want {
		t.Errorf("rows = %+v, want the replayed batch adding only its header, %+v", got, want)
	}
}

func startRefused(t *testing.T) (ingestFixture, items.Item) {
	t.Helper()
	f := startIngesting(t, integration.Options{})
	f.bunrei.Refuse(true)
	item := f.postRecord(t, "refused.json", `{"refused":"`+t.Name()+`"}`)
	f.handled(t, item)
	f.submissions(t, 1)
	n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND state = 'failed' AND job_id IS NULL", item.SHA256)
	if n != 1 {
		t.Fatalf("refused records with no job = %d, want 1", n)
	}
	f.bunrei.Refuse(false)
	return f, item
}

func TestResubmit_ARefusedRecordIsResubmitted(t *testing.T) {
	f, item := startRefused(t)

	f.retryItem(t, item)

	s := f.submissions(t, 2)[1]
	if want := ingest.SubmissionID(item.SHA256, integration.BunreiProfile, 1); s.ID != want || s.Job == "" {
		t.Fatalf("resubmission = %+v, want a Submit under %s queuing a job", s, want)
	}
	f.awaitRecord(t, item, "pending", s.Job, 1)
}

func TestResubmit_ARedeliveredRetriedEventSubmitsOnce(t *testing.T) {
	f, item := startRefused(t)
	retried := integration.Subscribe(t, ingest.Retried.Type())

	f.retryItem(t, item)
	e := retried.AwaitType(t, ingest.Retried.Type(), item.SHA256)
	job := f.submissions(t, 2)[1].Job
	f.awaitRecord(t, item, "pending", job, 1)

	integration.Redeliver(t, e)
	f.outcome(t, e, "repeat")

	if got := f.bunrei.Submissions(); len(got) != 2 {
		t.Errorf("submissions = %+v, want the refused one and one resubmission", got)
	}
	f.awaitRecord(t, item, "pending", job, 1)
}

func TestResubmit_ARefusedResubmissionEndsFailedWithNoJob(t *testing.T) {
	f, item := startRefused(t)
	ended := integration.Subscribe(t, ingest.IngestEnded.Type())
	f.bunrei.Refuse(true)

	f.retryItem(t, item)
	e := ended.AwaitType(t, ingest.IngestEnded.Type(), item.SHA256)

	var data map[string]any
	if err := json.Unmarshal(e.Data, &data); err != nil {
		t.Fatal(err)
	}
	if _, ok := data["job"]; ok || data["outcome"] != string(ingest.StateFailed) || data["error"] == nil {
		t.Errorf("ingest.ended = %s, want failed with the refusal and no job member", e.Data)
	}
	f.submissions(t, 2)
}
