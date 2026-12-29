//go:build integration

package integration_test

import (
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-web-sdk/webtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

func (f ingestFixture) story(t *testing.T, id string) ingest.Story {
	t.Helper()
	return webtest.Decode[ingest.Story](t, f.s.Client().Get(t, "/api/items/"+id+"/ingest"), http.StatusOK)
}

func (f ingestFixture) runs(t *testing.T, id string, n int) []ingest.Run {
	t.Helper()
	got := f.story(t, id).Runs
	if len(got) != n {
		t.Fatalf("runs = %+v, want %d", got, n)
	}
	return got
}

func value[T any](v *T) any {
	if v == nil {
		return nil
	}
	return *v
}

func at(t *testing.T, what string, got *time.Time, want time.Time) {
	t.Helper()
	if got == nil || !got.Equal(want.Truncate(time.Microsecond)) && !got.Equal(want.Round(time.Microsecond)) {
		t.Errorf("%s = %v, want the event's time %v", what, got, want)
	}
}

func ranAs(t *testing.T, r ingest.Run, retry int, job, outcome, reason any, batches, chunks int) {
	t.Helper()
	got := []any{r.Retry, value(r.JobID), nil, value(r.Error), r.Batches, r.Chunks}
	if r.Outcome != nil {
		got[2] = string(*r.Outcome)
	}
	if want := []any{retry, job, outcome, reason, batches, chunks}; !reflect.DeepEqual(got, want) {
		t.Errorf("run (retry, job, outcome, error, batches, chunks) = %v, want %v", got, want)
	}
	if (r.EndedAt == nil) != (outcome == nil) {
		t.Errorf("ended_at = %v beside the outcome %v", r.EndedAt, outcome)
	}
}

func TestRuns_ACompletedIngestTellsEachStageAndItsLatestAttempt(t *testing.T) {
	f := startFollowing(t)
	pending := f.story(t, f.item.ID)
	if value(pending.State) != ingest.StatePending || !pending.AddedAt.Equal(f.item.CreatedAt) || pending.Profile != integration.BunreiProfile || pending.SHA256 != f.item.SHA256 {
		t.Errorf("story of a queued ingest = %+v", pending)
	}
	queued := f.runs(t, f.item.ID, 1)[0]
	ranAs(t, queued, 0, f.job, nil, nil, 0, 0)
	if queued.QueuedAt == nil || queued.StartedAt != nil || queued.Attempt != nil || queued.ProcessedAt != nil {
		t.Errorf("queued run = %+v, want its queueing alone", queued)
	}

	first := f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	entries := []messaging.Entry{f.batch(t, chunkTexts(t, 0, 2)...)}
	second := f.bunrei.Started(t, f.job, 2, integration.StandardProfile())
	entries = append(entries, f.batch(t, chunkTexts(t, 2, 4)...))
	f.cursorAt(t, entries[1].Sequence)
	running := f.runs(t, f.item.ID, 1)[0]
	ranAs(t, running, 0, f.job, nil, nil, 2, 4)
	at(t, "started_at", running.StartedAt, first.Event.Time)
	if value(running.Attempt) != 2 {
		t.Errorf("attempt = %v, want the latest, 2", value(running.Attempt))
	}
	f.bunrei.Redeliver(t, f.job, first.Event)
	last := f.bunrei.Redeliver(t, f.job, second.Event)
	f.cursorAt(t, last)
	if again := f.runs(t, f.item.ID, 1)[0]; !reflect.DeepEqual(again, running) {
		t.Errorf("after both starts came again, run = %+v, want %+v", again, running)
	}

	completed := f.bunrei.Completed(t, f.job, integration.ManifestOf(t, entries...))
	f.events(t, ingest.Ingested.Type(), 1)
	done := f.runs(t, f.item.ID, 1)[0]
	ranAs(t, done, 0, f.job, "completed", nil, 2, 4)
	at(t, "started_at", done.StartedAt, first.Event.Time)
	at(t, "processed_at", done.ProcessedAt, completed.Event.Time)
	if got := f.story(t, f.item.ID); value(got.State) != ingest.StateCompleted || got.Retries != 0 {
		t.Errorf("story = %+v, want completed with no retry", got)
	}
}

func TestRuns_AnItemAddedOverContentAlreadyIngestedReadsTheRunsFromBeforeIt(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	batch := f.batch(t, chunkTexts(t, 0, 2)...)
	f.bunrei.Completed(t, f.job, integration.ManifestOf(t, batch))
	f.events(t, ingest.Ingested.Type(), 1)

	second := f.postRecord(t, "again.json", `{"followed":"`+t.Name()+`"}`)
	f.handled(t, second)
	if second.SHA256 != f.item.SHA256 {
		t.Fatalf("contents = %s and %s, want one", f.item.SHA256, second.SHA256)
	}
	before, after := f.story(t, f.item.ID), f.story(t, second.ID)
	if len(before.Runs) != 1 || !reflect.DeepEqual(before.Runs, after.Runs) {
		t.Fatalf("runs = %+v and %+v, want the content's one in both", before.Runs, after.Runs)
	}
	ended := after.Runs[0].EndedAt
	if !after.AddedAt.Equal(second.CreatedAt) || !ended.Before(after.AddedAt) {
		t.Errorf("the second item was added at %v, the run ended at %v; want the run's end before", after.AddedAt, ended)
	}
	if !before.AddedAt.Before(*ended) {
		t.Errorf("the first item was added at %v, the run ended at %v; want the item before", before.AddedAt, ended)
	}

	f.s.Client().Delete(t, "/api/items/"+f.item.ID).Expect(t, http.StatusNoContent)
	if left := f.story(t, second.ID); !reflect.DeepEqual(left, after) {
		t.Errorf("after the first item's deletion, story = %+v, want %+v", left, after)
	}
}

func TestRuns_ARetryOpensAnotherRunAndLeavesTheOneBeforeIt(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.batch(t, chunkTexts(t, 0, 2)...)
	failed := f.bunrei.Failed(t, f.job, 1, "the worker crashed")
	f.events(t, ingest.IngestEnded.Type(), 1)
	first := f.runs(t, f.item.ID, 1)[0]
	ranAs(t, first, 0, f.job, "failed", "the worker crashed", 1, 2)
	at(t, "processed_at", first.ProcessedAt, failed.Event.Time)

	f.retryItem(t, f.item)
	job := f.submissions(t, 2)[1].Job
	f.awaitRecord(t, f.item, "pending", job, 1)
	runs := f.runs(t, f.item.ID, 2)
	ranAs(t, runs[1], 1, job, nil, nil, 0, 0)
	if runs[1].QueuedAt == nil || !runs[1].QueuedAt.After(*first.EndedAt) || runs[1].StartedAt != nil {
		t.Errorf("the retry's run = %+v, want it queued after the first's end and not started", runs[1])
	}
	f.bunrei.Started(t, job, 1, integration.StandardProfile())
	batch := f.bunrei.Batch(t, job, batchOf(f.item.SHA256, chunkTexts(t, 0, 2)...))
	f.bunrei.Completed(t, job, integration.ManifestOf(t, batch))
	f.events(t, ingest.Ingested.Type(), 1)
	runs = f.runs(t, f.item.ID, 2)
	if !reflect.DeepEqual(runs[0], first) {
		t.Errorf("the first run = %+v, want it as it ended, %+v", runs[0], first)
	}
	ranAs(t, runs[1], 1, job, "completed", nil, 1, 2)
	if got := f.story(t, f.item.ID); got.Retries != 1 || value(got.State) != ingest.StateCompleted {
		t.Errorf("story = %+v, want completed after 1 retry", got)
	}
}

func TestRuns_ARetryThatFollowsItsJobAgainKeepsTheJobsStart(t *testing.T) {
	f := startFollowing(t)
	started := f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	batch := f.batch(t, chunkTexts(t, 0, 2)...)
	f.cursorAt(t, batch.Sequence)
	f.set(t, "UPDATE ingest SET state = 'failed', error = 'the follow failed' WHERE sha256 = $1")
	f.set(t, "UPDATE ingest_run SET outcome = 'failed', error = 'the follow failed', ended_at = now() WHERE sha256 = $1")
	first := f.runs(t, f.item.ID, 1)[0]

	f.retryItem(t, f.item)
	f.awaitRecord(t, f.item, "running", f.job, 1)
	f.bunrei.Completed(t, f.job, integration.ManifestOf(t, batch))
	f.events(t, ingest.Ingested.Type(), 1)
	runs := f.runs(t, f.item.ID, 2)
	if !reflect.DeepEqual(runs[0], first) {
		t.Errorf("the first run = %+v, want it as it ended, %+v", runs[0], first)
	}
	ranAs(t, runs[1], 1, f.job, "completed", nil, 1, 2)
	at(t, "the second run's started_at", runs[1].StartedAt, started.Event.Time)
	if value(runs[1].Attempt) != 1 {
		t.Errorf("the second run's attempt = %v, want the job's, 1", value(runs[1].Attempt))
	}
}

func TestRuns_ALateEventLeavesAnEndedRunAndOpensNone(t *testing.T) {
	for name, late := range map[string]func(t *testing.T, f followFixture, started messaging.Entry){
		"the start again": func(t *testing.T, f followFixture, started messaging.Entry) {
			f.bunrei.Redeliver(t, f.job, started.Event)
		},
		"a later attempt's start": func(t *testing.T, f followFixture, _ messaging.Entry) {
			f.bunrei.Started(t, f.job, 2, integration.StandardProfile())
		},
		"a batch": func(t *testing.T, f followFixture, _ messaging.Entry) { f.batch(t, chunkTexts(t, 0, 2)...) },
		"the job's completion": func(t *testing.T, f followFixture, _ messaging.Entry) {
			f.bunrei.Completed(t, f.job, integration.ManifestOf(t))
		},
		"the attempt's failure":  func(t *testing.T, f followFixture, _ messaging.Entry) { f.bunrei.Failed(t, f.job, 1, "late") },
		"the job's cancellation": func(t *testing.T, f followFixture, _ messaging.Entry) { f.bunrei.Cancelled(t, f.job) },
	} {
		t.Run(name, func(t *testing.T) {
			f := startFollowing(t)
			started := f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
			f.cursorAt(t, started.Sequence)
			f.set(t, "UPDATE ingest SET state = 'failed', error = 'ended' WHERE sha256 = $1")
			f.set(t, "UPDATE ingest_run SET outcome = 'failed', error = 'ended', ended_at = now() WHERE sha256 = $1")
			want := f.runs(t, f.item.ID, 1)
			late(t, f, started)
			f.outcome(t, event.Event{ID: f.job}, "handled")
			if got := f.runs(t, f.item.ID, 1); !reflect.DeepEqual(got, want) {
				t.Errorf("runs = %+v, want the ended one as it was, %+v", got, want)
			}
		})
	}
}

func TestRuns_AnEndOfTheJobBeforeLeavesTheRetrysRunOpen(t *testing.T) {
	f := startFollowing(t)
	started := f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.cursorAt(t, started.Sequence)
	job := uuid.NewV7().String()
	f.set(t, "UPDATE ingest_run SET outcome = 'failed', error = 'ended', ended_at = now() WHERE sha256 = $1")
	f.set(t, "UPDATE ingest SET state = 'pending', retries = 1, job_id = '"+job+"', follow_cursor = 0 WHERE sha256 = $1")
	f.set(t, "INSERT INTO ingest_run (sha256, profile, retry, job_id, queued_at) SELECT sha256, profile, 1, job_id, now() FROM ingest WHERE sha256 = $1")
	want := f.runs(t, f.item.ID, 2)
	f.bunrei.Failed(t, f.job, 1, "late")
	f.outcome(t, event.Event{ID: f.job}, "handled")
	if got := f.runs(t, f.item.ID, 2); !reflect.DeepEqual(got, want) {
		t.Errorf("runs = %+v, want %+v", got, want)
	}
}

func TestRuns_AnEndedRunIsNeverWrittenAgain(t *testing.T) {
	f := startFollowing(t)
	f.set(t, "UPDATE ingest_run SET outcome = 'cancelled', error = 'ended', ended_at = now() WHERE sha256 = $1")
	want := f.runs(t, f.item.ID, 1)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	f.bunrei.Failed(t, f.job, 1, "late")
	f.events(t, ingest.IngestEnded.Type(), 1)
	if got := f.runs(t, f.item.ID, 1); !reflect.DeepEqual(got, want) {
		t.Errorf("runs = %+v, want the ended one as it was, %+v", got, want)
	}
}

func TestRuns_AnIngestThatEndsWithoutItsJobSaysWhy(t *testing.T) {
	t.Run("a refused submission and its refused retry", func(t *testing.T) {
		f, item := startRefused(t)
		first := f.runs(t, item.ID, 1)[0]
		if first.Error == nil || value(first.Outcome) != ingest.StateFailed || first.JobID != nil || first.StartedAt != nil || first.ProcessedAt != nil || first.QueuedAt == nil {
			t.Errorf("run = %+v, want it failed with the refusal, no job, and no processing", first)
		}
		f.bunrei.Refuse(true)
		f.retryItem(t, item)
		processtest.WaitFor(t, "the retry's refusal", func() bool {
			runs := f.story(t, item.ID).Runs
			return len(runs) == 2 && runs[1].Outcome != nil
		})
		runs := f.runs(t, item.ID, 2)
		if !reflect.DeepEqual(runs[0], first) || runs[1].Retry != 1 || runs[1].Error == nil || runs[1].JobID != nil {
			t.Errorf("runs = %+v, want the first as it was and the retry refused too", runs)
		}
	})
	t.Run("a profile of no registered space", func(t *testing.T) {
		f := startFollowing(t)
		profile := integration.StandardProfile()
		profile.Dimensions = 7
		started := f.bunrei.Started(t, f.job, 1, profile)
		f.events(t, ingest.IngestEnded.Type(), 1)
		run := f.runs(t, f.item.ID, 1)[0]
		at(t, "started_at", run.StartedAt, started.Event.Time)
		if value(run.Outcome) != ingest.StateFailed || run.ProcessedAt != nil || run.Error == nil || !strings.Contains(*run.Error, "7 dimensions") {
			t.Errorf("run = %+v, want it started and failed by Mikoshi for its space", run)
		}
	})
	t.Run("a follow that ran out", func(t *testing.T) {
		f := startStalled(t, "runsout")
		run := f.runs(t, f.item.ID, 1)[0]
		ranAs(t, run, 0, f.job, "failed", "the follow failed its final attempt", 0, 0)
		if run.ProcessedAt != nil {
			t.Errorf("processed_at = %v, want none: Bunrei did not end the job", run.ProcessedAt)
		}
	})
}

func TestRuns_TheReadOfAnItemNeverSubmittedAndItsRefusals(t *testing.T) {
	f := startRetrying(t)
	exec(t, f.db.Pool, "DELETE FROM ingest WHERE sha256 = $1", f.item.SHA256)
	if n := countRows(t, f.db, "SELECT count(*) FROM ingest_run"); n != 0 {
		t.Errorf("runs of a deleted record = %d, want none", n)
	}
	got := f.story(t, f.item.ID)
	if got.State != nil || got.Runs == nil || len(got.Runs) != 0 || !got.AddedAt.Equal(f.item.CreatedAt) {
		t.Errorf("story = %+v, want the item's own creation alone", got)
	}
	c := f.s.Client()
	if p := c.Get(t, "/api/items/"+uuid.NewV7().String()+"/ingest").Problem(t, http.StatusNotFound); p.Detail != items.ErrItemNotFound.Error() {
		t.Errorf("unknown item's detail = %q", p.Detail)
	}
	_ = c.Get(t, "/api/items/one/ingest").Problem(t, http.StatusBadRequest)
}

func TestRuns_TheStoryIsReadWhileIngestIsOff(t *testing.T) {
	f := startFollowing(t)
	f.bunrei.Started(t, f.job, 1, integration.StandardProfile())
	batch := f.batch(t, chunkTexts(t, 0, 2)...)
	f.bunrei.Completed(t, f.job, integration.ManifestOf(t, batch))
	f.events(t, ingest.Ingested.Type(), 1)
	want := f.story(t, f.item.ID)

	f.s.Stop(t)
	*f.s = *integration.Start(t, integration.Options{Database: f.db})
	if got := f.story(t, f.item.ID); !reflect.DeepEqual(got, want) || len(got.Runs) != 1 {
		t.Errorf("story with ingest off = %+v, want %+v", got, want)
	}
	later := f.postRecord(t, "later.json", `{"later":"`+t.Name()+`"}`)
	if got := f.story(t, later.ID); got.State != nil || len(got.Runs) != 0 {
		t.Errorf("story of an item added with ingest off = %+v, want no state and no runs", got)
	}
	_ = f.s.Client().Get(t, "/api/items/"+uuid.NewV7().String()+"/ingest").Problem(t, http.StatusNotFound)
	f.s.Client().Post(t, retryPath(f.item.ID), nil).Expect(t, http.StatusNotFound)
}

func TestRuns_TheMigrationGivesEachRecordItsLatestRun(t *testing.T) {
	db := integration.Database(t)
	c := integration.Start(t, integration.Options{Database: db}).Client()
	steps := stepsTo(t, "ingest_run")
	stepSchema(t, c, -steps)
	insert := func(digit, state string, reason any, retries int, job any) string {
		sha := strings.Repeat(digit, 64)
		exec(t, db.Pool, `INSERT INTO blob (sha256, size, status) VALUES ($1, 1, 'available')`, sha)
		exec(t, db.Pool, `INSERT INTO ingest (sha256, profile, state, error, retries, job_id, created_at, updated_at)
			VALUES ($1, 'p', $2, $3, $4, $5, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')`, sha, state, reason, retries, job)
		return sha
	}
	job := uuid.NewV7().String()
	want := map[string]string{
		insert("a", "completed", nil, 0, job):    "0|" + job + "|2026-01-01|2026-01-02|completed|",
		insert("b", "failed", "no", 2, job):      "2|" + job + "||2026-01-02|failed|no",
		insert("c", "running", nil, 0, job):      "0|" + job + "|2026-01-01|||",
		insert("d", "failed", "refused", 0, nil): "0||2026-01-01|2026-01-02|failed|refused",
	}
	stepSchema(t, c, steps)
	for sha, run := range want {
		var got string
		err := db.Pool.QueryRowContext(t.Context(), `SELECT concat_ws('|', retry, coalesce(job_id::text, ''),
			coalesce(to_char(queued_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'), ''), coalesce(to_char(ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'), ''),
			coalesce(outcome, ''), coalesce(error, '')) FROM ingest_run WHERE sha256 = $1`, sha).Scan(&got)
		if err != nil || got != run {
			t.Errorf("run of %s... = %q, %v; want %q", sha[:4], got, err, run)
		}
	}
	stepSchema(t, c, -steps)
	stepSchema(t, c, steps)
	if n := countRows(t, db, "SELECT count(*) FROM ingest_run"); n != len(want) {
		t.Errorf("runs after the migration goes down and up = %d, want %d", n, len(want))
	}
}
