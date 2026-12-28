package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strconv"
	"time"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/docinfer"
	"github.com/standards-lab/docproc/dispatch"
	"github.com/standards-lab/docproc/metadata"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/sqlate"
)

// Follower is the follow queue's worker group, and the consumer the inbox
// claims each job event a follow handles under.
const Follower = "ingest-follow"

// Exhauster is the follow queue's dead-letter worker group, which hands
// off or ends the ingest of each follow that failed its final attempt.
const Exhauster = "ingest-exhausted"

const (
	reasonDeleted      = "the content was deleted while its job ran"
	reasonRetryDeleted = "the content was deleted before its retry was submitted"
)

const (
	inputPart     = "/"
	metadataLimit = 1 << 20
)

// Follow runs the follow job f, the handler go-messaging's Runtime.Work
// hands each delivery of the follow queue, and returns its outcome: nil
// acknowledges the job, and any other error redelivers it, so another
// follower resumes it.
//
// Follow first holds the content's blob row, as [Service.Submit] does, so
// it waits for a submission still committing, and locks the content's
// ingest record. A record that has ended, or names another job, ends the
// follow; content whose blob and record are both gone ends it too. A
// content still held with no record is a submission that rolled back, an
// error, so the job is redelivered until its redelivered submission
// records it.
//
// Under the hold, the follow reads the creation time of Bunrei's job stream
// from its Info. The record's first follow records it beside the cursor, to
// the microsecond, as the column keeps it; a later follow whose stream's
// creation time is not the recorded one, to the microsecond, takes the
// recorded one. The follow then reads the job's events on its subject in
// order, after the record's cursor, the stream sequence of the last event
// it handled, as each is stored, under that creation time: a stream found
// deleted or recreated, when the follow starts or while it reads, ends the
// follow with an error that names the stream's recorded creation time and
// wraps go-messaging's ErrStreamReplaced, marked event.Permanent, so the
// follow is dead-lettered and [Service.Exhausted] ends the ingest failed
// with it.
//
// Each event it acts on is handled in a transaction of its own, which
// holds the content's blob row and locks the record. A record that has
// ended since the follow began, as another follow of the job or its dead
// letter leaves it, or that names another job, as a retry's resubmission
// leaves it, ends the follow and claims nothing, so the follow a retry
// enqueues handles the event. Otherwise the transaction claims the event
// under [Follower] in the inbox: a redelivered event changes nothing but
// the cursor, one at or behind the cursor is skipped, and content whose
// blob is gone ends the ingest cancelled, raising [IngestEnded], and
// cancels the job. Otherwise:
//
//   - bunrei.job.started resolves the embedding space, the registered
//     space whose capability, served model, settings, and dimensions are
//     the started profile's, and the chunker, registering one not yet
//     registered, and moves the record running under both. A profile no
//     registered space matches ends the ingest failed, raising
//     [IngestEnded], writes no batch, and cancels the job.
//   - bunrei.job.batch writes the batch's source occurrences, sources,
//     chunks, and embeddings, each kept when a row of its key exists, so a
//     replayed batch adds none, records the batch's header, and raises
//     [BatchCommitted].
//   - bunrei.job.output of docproc's media metadata on the input part,
//     whose record Follow first fetches from Bunrei with GetOutput,
//     records the content's duration when the record gives one.
//   - bunrei.job.completed tallies the record's committed batch headers
//     for the job, every attempt's in sequence order, with Bunrei's
//     client.Tally, and compares them with the event's manifest. A match
//     ends the ingest completed, fills the recorded duration on every item
//     over the content, and raises [Ingested]; a mismatch ends it
//     incomplete, keeping the committed rows, and raises [IngestEnded].
//   - bunrei.job.failed ends the ingest failed, with Bunrei's error, and
//     bunrei.job.cancelled ends it cancelled, each raising [IngestEnded].
//
// Each record change commits with the like change of the content's current
// run ([Run]), an attempt's started its start and any end its end.
//
// Each of the three terminal events ends the follow. Every other event is
// read past, as is an output of another kind or part, or one whose record
// gives no duration. Each transaction moves the record's cursor to its
// event, so a follower that resumes the job reads on after it. Data that
// does not decode is refused with event.Permanent. A follow that fails its
// final attempt is dead-lettered, and [Service.Exhausted] hands it off or
// ends its ingest. When ctx ends, Follow returns its error.
func (s *Service) Follow(ctx context.Context, f Follow) error {
	b, err := s.begin(ctx, f)
	if err != nil || !b.ok {
		return err
	}
	subject := s.deps.JobsPrefix + "." + f.Job
	for entry, err := range s.deps.Jobs.Follow(ctx, subject, b.r.Cursor, messaging.FollowOptions{Created: b.created}) {
		if errors.Is(err, messaging.ErrStreamReplaced) {
			return fmt.Errorf("ingest: follow job %s: Bunrei's job stream created at %s was deleted or recreated, so its sequences no longer name the job's events: %w",
				f.Job, b.created.Format(time.RFC3339Nano), err)
		}
		if err != nil {
			return fmt.Errorf("ingest: follow job %s: %w", f.Job, err)
		}
		done, err := s.handle(ctx, f, entry)
		if err != nil || done {
			return err
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return errFollowEnded
}

type begun struct {
	r       Record
	created time.Time
	ok      bool
}

func (s *Service) begin(ctx context.Context, f Follow) (begun, error) {
	return s.store.db.Transact(ctx, func(tx *sqlate.Tx) (begun, error) {
		held, err := s.deps.Items.Hold(ctx, tx, f.SHA256)
		if err != nil {
			return begun{}, err
		}
		r, found, err := s.store.lock(ctx, tx, f)
		switch {
		case err != nil:
			return begun{}, err
		case !found && held:
			return begun{}, errNotRecorded
		case !found || r.JobID == nil || *r.JobID != f.Job || r.State.Ended():
			return begun{}, nil
		}
		created, err := s.stream(ctx, tx, f, r.Created)
		return begun{r: r, created: created, ok: err == nil}, err
	}, nil)
}

func (s *Service) stream(ctx context.Context, tx *sqlate.Tx, f Follow, recorded *time.Time) (time.Time, error) {
	info, err := s.deps.Jobs.Info(ctx)
	if err != nil {
		return time.Time{}, fmt.Errorf("ingest: follow job %s: the job stream's info: %w", f.Job, err)
	}
	current := info.Created.UTC()
	if recorded == nil {
		return current, s.store.recordStream(ctx, tx, f, current.Truncate(time.Microsecond))
	}
	if stored := recorded.UTC(); !current.Truncate(time.Microsecond).Equal(stored) {
		return stored, nil
	}
	return current, nil
}

func (s *Service) handle(ctx context.Context, f Follow, entry messaging.Entry) (bool, error) {
	switch entry.Event.Type {
	case client.TypeStarted:
		return s.step(ctx, f, entry, s.started)
	case client.TypeOutput:
		return s.output(ctx, f, entry)
	case client.TypeBatch:
		return s.step(ctx, f, entry, s.batch)
	case client.TypeCompleted:
		return s.terminal(ctx, f, entry, s.completed)
	case client.TypeFailed:
		return s.terminal(ctx, f, entry, s.failed)
	case client.TypeCancelled:
		return s.terminal(ctx, f, entry, s.cancelled)
	}
	return false, nil
}

func (s *Service) terminal(ctx context.Context, f Follow, entry messaging.Entry, fn act) (bool, error) {
	if _, err := s.step(ctx, f, entry, fn); err != nil {
		return false, err
	}
	return true, nil
}

type act func(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, r Record, entry messaging.Entry) (bool, error)

func (s *Service) step(ctx context.Context, f Follow, entry messaging.Entry, fn act) (bool, error) {
	return s.transact(ctx, func(tx *sqlate.Tx, q *event.Queue) (bool, error) {
		held, err := s.deps.Items.Hold(ctx, tx, f.SHA256)
		if err != nil {
			return false, err
		}
		r, found, err := s.store.lock(ctx, tx, f)
		switch {
		case err != nil:
			return false, err
		case found && (r.State.Ended() || r.JobID == nil || *r.JobID != f.Job):
			return true, nil
		}
		first, err := s.deps.Inbox.Claim(ctx, tx, Follower, entry.Event)
		switch {
		case err != nil:
			return false, err
		case !first && found:
			return false, s.store.moveCursor(ctx, tx, f, entry.Sequence)
		case !first:
			return false, nil
		case !held:
			return true, s.cancel(ctx, tx, q, f, entry, StateCancelled, reasonDeleted)
		case !found:
			return true, nil
		case entry.Sequence <= r.Cursor:
			return false, nil
		}
		return fn(ctx, tx, q, f, r, entry)
	})
}

func (s *Service) transact(ctx context.Context, fn func(tx *sqlate.Tx, q *event.Queue) (bool, error)) (bool, error) {
	if s.deps.Gate != nil {
		release, err := s.deps.Gate.Shared(ctx)
		if err != nil {
			return false, err
		}
		defer release()
	}
	return s.store.db.Transact(ctx, s.deps.Events.Emit(ctx, fn), nil)
}

func (s *Service) started(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, _ Record, entry messaging.Entry) (bool, error) {
	var st client.Started
	if err := json.Unmarshal(entry.Event.Data, &st); err != nil {
		return false, event.Permanent(fmt.Errorf("ingest: job %s's started %s: %w", f.Job, entry.Event.ID, err))
	}
	if err := s.store.runStarted(ctx, tx, f, eventTime(entry.Event), st.Attempt); err != nil {
		return false, err
	}
	space, ok, err := s.store.space(ctx, tx, st.Profile)
	if err != nil {
		return false, err
	}
	if !ok {
		id := st.Profile.Embeddings
		reason := fmt.Sprintf("no registered embedding space is %s %s with settings %s and %d dimensions",
			id.Capability, id.Model, id.Settings, st.Profile.Dimensions)
		return true, s.cancel(ctx, tx, q, f, entry, StateFailed, reason)
	}
	chunker, err := s.store.chunker(ctx, tx, st.Profile.Chunker)
	if err != nil {
		return false, err
	}
	return false, s.store.started(ctx, tx, f, space, chunker, entry.Sequence)
}

func (s *Service) batch(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, r Record, entry messaging.Entry) (bool, error) {
	e := entry.Event
	if r.Space == nil || r.Chunker == nil {
		return false, fmt.Errorf("ingest: job %s's batch %s: %w", f.Job, e.ID, errUnresolved)
	}
	seq, err := strconv.ParseUint(e.Extensions[client.ExtSequence], 10, 64)
	if err != nil {
		return false, event.Permanent(fmt.Errorf("ingest: job %s's batch %s: %s: %w", f.Job, e.ID, client.ExtSequence, err))
	}
	chunks, err := strconv.Atoi(e.Extensions[client.ExtBatchChunks])
	if err != nil {
		return false, event.Permanent(fmt.Errorf("ingest: job %s's batch %s: %s: %w", f.Job, e.ID, client.ExtBatchChunks, err))
	}
	digest := e.Extensions[client.ExtBatchDigest]
	var b docinfer.Batch
	if err := json.Unmarshal(e.Data, &b); err != nil {
		return false, event.Permanent(fmt.Errorf("ingest: job %s's batch %s: %w", f.Job, e.ID, err))
	}
	if err := s.store.writeBatch(ctx, tx, f, *r.Space, *r.Chunker, b); err != nil {
		return false, err
	}
	if err := s.store.header(ctx, tx, f, seq, digest, chunks); err != nil {
		return false, err
	}
	if err := s.store.moveCursor(ctx, tx, f, entry.Sequence); err != nil {
		return false, err
	}
	raiseCommitted(ctx, q, f, e, seq, digest, chunks)
	return false, nil
}

func (s *Service) output(ctx context.Context, f Follow, entry messaging.Entry) (bool, error) {
	seconds, ok, err := s.duration(ctx, f, entry.Event)
	if err != nil || !ok {
		return false, err
	}
	return s.step(ctx, f, entry, func(ctx context.Context, tx *sqlate.Tx, _ *event.Queue, f Follow, _ Record, entry messaging.Entry) (bool, error) {
		return false, s.store.measure(ctx, tx, f, seconds, entry.Sequence)
	})
}

func (s *Service) duration(ctx context.Context, f Follow, e event.Event) (float64, bool, error) {
	var d dispatch.Event
	if err := json.Unmarshal(e.Data, &d); err != nil {
		return 0, false, event.Permanent(fmt.Errorf("ingest: job %s's output %s: %w", f.Job, e.ID, err))
	}
	if d.Part.ID != inputPart || d.Output == nil || d.Output.MediaType != dispatch.MediaMediaMetadata {
		return 0, false, nil
	}
	body, err := s.deps.Bunrei.GetOutput(ctx, d.Output.SHA256)
	if err != nil {
		return 0, false, fmt.Errorf("ingest: job %s's media metadata %s: %w", f.Job, d.Output.SHA256, err)
	}
	defer func() { _ = body.Close() }()
	var m metadata.Media
	if err := json.NewDecoder(io.LimitReader(body, metadataLimit)).Decode(&m); err != nil {
		return 0, false, fmt.Errorf("ingest: job %s's media metadata %s: %w", f.Job, d.Output.SHA256, err)
	}
	return m.Duration, m.Duration > 0, nil
}

func (s *Service) completed(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, r Record, entry messaging.Entry) (bool, error) {
	var want client.Manifest
	if err := json.Unmarshal(entry.Event.Data, &want); err != nil {
		return false, event.Permanent(fmt.Errorf("ingest: job %s's completed %s: %w", f.Job, entry.Event.ID, err))
	}
	got, err := s.store.tally(ctx, tx, f)
	if err != nil {
		return false, err
	}
	if got.Batches != want.Batches || got.Chunks != want.Chunks || got.Digest != want.Digest {
		reason := fmt.Sprintf("the committed batches tally %d batches of %d chunks with digest %s, the manifest %d of %d with digest %s",
			got.Batches, got.Chunks, got.Digest, want.Batches, want.Chunks, want.Digest)
		return true, s.end(ctx, tx, q, f, entry, StateIncomplete, reason)
	}
	if err := s.store.ended(ctx, tx, f, StateCompleted, "", entry.Sequence, processedAt(entry.Event)); err != nil {
		return false, err
	}
	if r.Duration != nil {
		if err := s.deps.Items.FillDuration(ctx, tx, f.SHA256, *r.Duration); err != nil {
			return false, err
		}
	}
	raiseIngested(ctx, q, f, entry.Event, r.Duration)
	return true, nil
}

func (s *Service) failed(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, _ Record, entry messaging.Entry) (bool, error) {
	var failure client.Failed
	if err := json.Unmarshal(entry.Event.Data, &failure); err != nil {
		return false, event.Permanent(fmt.Errorf("ingest: job %s's failed %s: %w", f.Job, entry.Event.ID, err))
	}
	return true, s.end(ctx, tx, q, f, entry, StateFailed, failure.Error)
}

func (s *Service) cancelled(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, _ Record, entry messaging.Entry) (bool, error) {
	return true, s.end(ctx, tx, q, f, entry, StateCancelled, "")
}

// Exhausted ends the ingest of the follow job f failed, or hands the
// follow off, the handler go-messaging's Runtime.Work hands each dead
// letter of the follow queue under [Exhauster]: the follow failed its
// final attempt, max_deliver reached, or the queue refused it. It returns
// the outcome as [Service.Follow] does.
//
// In one transaction, it holds the content's blob row, as
// [Service.Follow] does, claims the follow job's event under [Exhauster]
// in the inbox, and locks the content's ingest record. A repeated dead
// letter of one follow job, whenever it comes, changes nothing more. A
// record that is gone, has ended, or names another job is left as it is.
// A dead letter whose last attempt returned no error, as when each of its
// deliveries ended with a draining replica, and whose record's cursor has
// moved past f.From is handed off: the follow is enqueued again, From the
// record's cursor, under the event ID <job>@<cursor>, or
// <job>@<cursor>/<retry> for a follow a retry enqueued, and the ingest
// runs on. Any other dead letter, one that errored or one whose follow
// made no progress, f.From nil included, ends the record failed, its
// cursor where it stood, with the reason the dead letter's last error
// gives, and raises [IngestEnded], caused by the follow job's event. When
// ctx ends, Exhausted returns its error.
func (s *Service) Exhausted(ctx context.Context, f Follow) error {
	reason := "the follow failed its final attempt"
	d, dead := messaging.DeadLetterOf(ctx)
	if dead && d.Errored {
		reason = fmt.Sprintf("the follow failed its final attempt, %d: %s", d.Attempts, d.Err)
	}
	cause, err := followJob(s.deps.Source, f, time.Now())
	if err != nil {
		return err
	}
	_, err = s.transact(ctx, func(tx *sqlate.Tx, q *event.Queue) (bool, error) {
		if _, err := s.deps.Items.Hold(ctx, tx, f.SHA256); err != nil {
			return false, err
		}
		first, err := s.deps.Inbox.Claim(ctx, tx, Exhauster, cause)
		if err != nil || !first {
			return false, err
		}
		r, found, err := s.store.lock(ctx, tx, f)
		if err != nil || !found || r.State.Ended() || r.JobID == nil || *r.JobID != f.Job {
			return false, err
		}
		if dead && !d.Errored && f.From != nil && r.Cursor > *f.From {
			return false, s.enqueue(ctx, Follow{SHA256: f.SHA256, Profile: f.Profile, Job: f.Job, From: new(r.Cursor), Retry: f.Retry})
		}
		return true, s.end(ctx, tx, q, f, messaging.Entry{Event: cause, Sequence: r.Cursor}, StateFailed, reason)
	})
	return err
}

func eventTime(e event.Event) *time.Time {
	if e.Time.IsZero() {
		return nil
	}
	return &e.Time
}

func processedAt(e event.Event) *time.Time {
	switch e.Type {
	case client.TypeCompleted, client.TypeFailed, client.TypeCancelled:
		return eventTime(e)
	}
	return nil
}

func (s *Service) end(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, entry messaging.Entry, outcome State, reason string) error {
	if err := s.store.ended(ctx, tx, f, outcome, reason, entry.Sequence, processedAt(entry.Event)); err != nil {
		return err
	}
	raiseEnded(ctx, q, f, entry.Event, outcome, reason)
	return nil
}

func (s *Service) cancel(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, entry messaging.Entry, outcome State, reason string) error {
	if err := s.end(ctx, tx, q, f, entry, outcome, reason); err != nil {
		return err
	}
	err := s.deps.Bunrei.CancelJob(ctx, f.Job)
	if errors.Is(err, client.ErrJobEnded) || errors.Is(err, client.ErrJobNotFound) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("ingest: cancel job %s: %w", f.Job, err)
	}
	return nil
}
