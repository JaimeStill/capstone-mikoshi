package ingest

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/docinfer"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/sqlate"
)

// Follower is the follow queue's worker group, and the consumer the inbox
// claims each job event a follow handles under.
const Follower = "ingest-follow"

const reasonDeleted = "the content was deleted while its job ran"

// Follow runs the follow job f, the handler go-messaging's Runtime.Work
// hands each delivery of the follow queue, and returns its outcome: nil
// acknowledges the job, and any other error redelivers it, so another
// follower resumes it.
//
// Follow first holds the content's blob row, as [Service.Submit] does, so
// it waits for a submission still committing, and reads the content's
// ingest record. A record that has ended, or names another job, ends the
// follow; content whose blob and record are both gone ends it too. A
// content still held with no record is a submission that rolled back, an
// error, so the job is redelivered until its redelivered submission
// records it.
//
// The follow then reads the job's events on its subject in order, after
// the record's cursor, the stream sequence of the last event it handled,
// as each is stored. Each event it acts on is handled in a transaction of
// its own, which holds the content's blob row, claims the event under
// [Follower] in the inbox, and locks the record: a redelivered event
// changes nothing but the cursor, one at or behind the cursor is skipped,
// and content whose blob is gone ends the ingest cancelled, raising
// [IngestEnded], and cancels the job. Otherwise:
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
//   - bunrei.job.completed, failed, and cancelled end the follow, the
//     record as it stands.
//
// Every other event is read past. Each transaction moves the record's
// cursor to its event, so a follower that resumes the job reads on after
// it. Data that does not decode is refused with event.Permanent. When ctx
// ends, Follow returns its error.
func (s *Service) Follow(ctx context.Context, f Follow) error {
	r, ok, err := s.begin(ctx, f)
	if err != nil || !ok {
		return err
	}
	subject := s.deps.JobsPrefix + "." + f.Job
	for entry, err := range s.deps.Jobs.Follow(ctx, subject, r.Cursor, messaging.FollowOptions{}) {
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

func (s *Service) begin(ctx context.Context, f Follow) (Record, bool, error) {
	type begun struct {
		r  Record
		ok bool
	}
	b, err := s.store.db.Transact(ctx, func(tx *sqlate.Tx) (begun, error) {
		held, err := s.deps.Items.Hold(ctx, tx, f.SHA256)
		if err != nil {
			return begun{}, err
		}
		r, err := s.store.find(ctx, tx, f.SHA256, f.Profile)
		switch {
		case errors.Is(err, sql.ErrNoRows) && held:
			return begun{}, errNotRecorded
		case errors.Is(err, sql.ErrNoRows):
			return begun{}, nil
		case err != nil:
			return begun{}, err
		}
		return begun{r: r, ok: r.JobID != nil && *r.JobID == f.Job && !r.State.Ended()}, nil
	}, nil)
	return b.r, b.ok, err
}

func (s *Service) handle(ctx context.Context, f Follow, entry messaging.Entry) (bool, error) {
	switch entry.Event.Type {
	case client.TypeStarted:
		return s.step(ctx, f, entry, s.started)
	case client.TypeBatch:
		return s.step(ctx, f, entry, s.batch)
	case client.TypeCompleted, client.TypeFailed, client.TypeCancelled:
		return s.terminal(ctx, f, entry)
	}
	return false, nil
}

func (s *Service) terminal(context.Context, Follow, messaging.Entry) (bool, error) {
	return true, nil
}

type act func(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, r Record, entry messaging.Entry) (bool, error)

func (s *Service) step(ctx context.Context, f Follow, entry messaging.Entry, fn act) (bool, error) {
	if s.deps.Gate != nil {
		release, err := s.deps.Gate.Shared(ctx)
		if err != nil {
			return false, err
		}
		defer release()
	}
	return s.store.db.Transact(ctx, s.deps.Events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (bool, error) {
		held, err := s.deps.Items.Hold(ctx, tx, f.SHA256)
		if err != nil {
			return false, err
		}
		first, err := s.deps.Inbox.Claim(ctx, tx, Follower, entry.Event)
		if err != nil {
			return false, err
		}
		r, found, err := s.store.lock(ctx, tx, f)
		switch {
		case err != nil:
			return false, err
		case !first && found:
			return false, s.store.moveCursor(ctx, tx, f, entry.Sequence)
		case !first:
			return false, nil
		case !held:
			return true, s.cancel(ctx, tx, q, f, entry, StateCancelled, reasonDeleted)
		case !found || r.State.Ended():
			return true, nil
		case entry.Sequence <= r.Cursor:
			return false, nil
		}
		return fn(ctx, tx, q, f, r, entry)
	}), nil)
}

func (s *Service) started(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, _ Record, entry messaging.Entry) (bool, error) {
	var st client.Started
	if err := json.Unmarshal(entry.Event.Data, &st); err != nil {
		return false, event.Permanent(fmt.Errorf("ingest: job %s's started %s: %w", f.Job, entry.Event.ID, err))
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
		return false, event.Permanent(err)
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

func (s *Service) end(ctx context.Context, tx *sqlate.Tx, q *event.Queue, f Follow, entry messaging.Entry, outcome State, reason string) error {
	if err := s.store.ended(ctx, tx, f, outcome, reason, entry.Sequence); err != nil {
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
