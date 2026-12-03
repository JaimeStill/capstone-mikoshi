package ingest

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"time"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/inbox"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/correlation"
	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
)

// SubmitLimit is Bunrei's small-document limit, the most content one
// Submit carries: content past it goes through Bunrei's resumable upload.
const SubmitLimit = 4 << 20

const (
	uploadAttempts = 3
	uploadDelay    = time.Second
)

var hexSHA256 = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Service is the ingest domain service: the submission of each new
// content to Bunrei under one processing profile, the follow of each
// submission's job, and the ingest records that keep where each content's
// ingest stands.
type Service struct {
	store *store
	deps  Dependencies
}

// Dependencies is what [New] builds the service over besides the database.
type Dependencies struct {
	// Items is the items service whose blobs ingest submits and holds.
	Items *items.Service
	// Bunrei is the client of Bunrei's API.
	Bunrei *client.Client
	// Profile is the processing profile every submission names.
	Profile string
	// Jobs is Bunrei's job stream, which a follow reads each job's events
	// from on its subject, JobsPrefix followed by the job's ID.
	Jobs       JobStream
	JobsPrefix string
	// Queue is the follow queue each submitted job's follow is enqueued on,
	// as an event of Source.
	Queue  messaging.Queue
	Source string
	// Inbox claims each job event a follow handles, under [Follower].
	Inbox *inbox.Inbox
	// Events is the recorder the follow emits its events through.
	Events *Recorder
	// Gate is the quiesce gate each job event's transaction holds shared;
	// nil holds none.
	Gate messaging.Gate
}

// JobStream is Bunrei's job stream as a follow reads it: the Journal it
// follows each job's subject on, and the stream's Info, whose creation
// time names the stream a follow's cursor belongs to.
type JobStream interface {
	messaging.Journal
	Info(ctx context.Context) (messaging.StreamInfo, error)
}

// New constructs the service over the database the domains share and d.
// Construction compiles and binds the statements and performs no I/O.
func New(db *data.Database, d Dependencies) *Service {
	return &Service{store: newStore(db), deps: d}
}

// SubmissionID returns the idempotency ID of the submission of the
// content sha256 names under profile, so every submission of one content
// under one profile, a retry included, names the same ID, and Bunrei
// returns the first job for a repeated Submit.
func SubmissionID(sha256, profile string) string {
	return "mikoshi/" + profile + "/" + sha256
}

// Submit submits the content of a created item to Bunrei under the
// service's profile, once per content, in one transaction: it first runs
// claim, and on a repeated event commits nothing more; it then holds the
// content's blob row, as an item create does, so the orphaned blobs'
// reclaimer waits for it and then finds the content fresh, and submits
// nothing for content that is gone. Content with an ingest record under
// the profile, ingested, in flight, or failed, submits nothing. Otherwise
// it reads the content from the object store and submits it, with no
// extraction. Content within [SubmitLimit] goes as one Submit under
// [SubmissionID], so Bunrei answers a repeated Submit with the first job.
// Larger content is spooled to a temporary file and sent as Bunrei's
// resumable upload, and the completed upload is kept, committed apart
// from the transaction, before CompleteUpload queues it; the upload is
// the submission's idempotency key, so a submission that finds an upload
// kept by one that rolled back completes that upload again, and Bunrei
// answers the first job, uploading the content anew only when Bunrei no
// longer holds the upload. The job Bunrei queues is recorded pending, the
// kept upload deleted, and the job's follow enqueued on the follow queue
// before the transaction commits, under the job's ID as its event ID, so
// the queue stores a resubmission's follow once; a follow that starts
// before the commit waits on the blob row's hold. A submission Bunrei
// refuses as invalid, too large, conflicting, or of an unknown profile is
// recorded failed with the refusal. Any other error
// rolls everything back but a kept upload, the claim included, for the
// event's redelivery to submit again. Created data whose SHA-256 is not
// 64 lowercase hex digits is refused with event.Permanent.
func (s *Service) Submit(ctx context.Context, c Created, claim Claim) error {
	if !hexSHA256.MatchString(c.SHA256) {
		return event.Permanent(fmt.Errorf("ingest: item %s: sha256 %q is not 64 lowercase hex digits", c.ID, c.SHA256))
	}
	_, err := s.store.db.Transact(ctx, func(tx *sqlate.Tx) (struct{}, error) {
		first, err := claim(ctx, tx)
		if err != nil || !first {
			return struct{}{}, err
		}
		held, err := s.deps.Items.Hold(ctx, tx, c.SHA256)
		if err != nil || !held {
			return struct{}{}, err
		}
		_, err = s.store.find(ctx, tx, c.SHA256, s.deps.Profile)
		if !errors.Is(err, sql.ErrNoRows) {
			return struct{}{}, err
		}
		r, err := s.submit(ctx, tx, c)
		if err != nil {
			return struct{}{}, err
		}
		if err := s.store.record(ctx, tx, r); err != nil || r.JobID == nil {
			return struct{}{}, err
		}
		return struct{}{}, s.enqueue(ctx, Follow{SHA256: r.SHA256, Profile: r.Profile, Job: *r.JobID, From: new(uint64(0))})
	}, nil)
	return err
}

// Retry retries the ingest of the content of the item id names, under
// the service's profile, in one transaction: it holds the content's blob
// row, as [Service.Submit] does, so the orphaned blobs' reclaimer waits
// for it, locks the content's ingest record, resets a failed, cancelled,
// or incomplete record to pending, clearing its reason and adding one to
// its retries, and emits [Retried], whose data it returns. An unknown item
// is sql.ErrNoRows, and a malformed id items.ErrValidation. Content with
// no record under the profile, or whose blob is gone, is [ErrNoRecord],
// and a record in any other state [ErrNotRetryable].
func (s *Service) Retry(ctx context.Context, id string) (RetriedData, error) {
	item, err := s.deps.Items.Find(ctx, id)
	if err != nil {
		return RetriedData{}, err
	}
	f := Follow{SHA256: item.SHA256, Profile: s.deps.Profile}
	return s.store.db.Transact(ctx, s.deps.Events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (RetriedData, error) {
		held, err := s.deps.Items.Hold(ctx, tx, f.SHA256)
		if err != nil {
			return RetriedData{}, err
		}
		r, found, err := s.store.lock(ctx, tx, f)
		switch {
		case err != nil:
			return RetriedData{}, err
		case !held || !found:
			return RetriedData{}, ErrNoRecord
		case !r.State.Retryable():
			return RetriedData{}, fmt.Errorf("%w: the ingest is %s", ErrNotRetryable, r.State)
		}
		if err := s.store.retry(ctx, tx, f); err != nil {
			return RetriedData{}, err
		}
		d := RetriedData{SHA256: f.SHA256, Profile: f.Profile, State: StatePending, Retries: r.Retries + 1}
		Retried.Raise(q, f.SHA256, d, correlation.RaiseOptions(ctx))
		return d, nil
	}), nil)
}

func (s *Service) enqueue(ctx context.Context, f Follow) error {
	e, err := followJob(s.deps.Source, f, time.Now())
	if err == nil {
		err = s.deps.Queue.Enqueue(ctx, e)
	}
	if err != nil {
		return fmt.Errorf("ingest: enqueue the follow of job %s: %w", f.Job, err)
	}
	return nil
}

func (s *Service) submit(ctx context.Context, tx *sqlate.Tx, c Created) (Record, error) {
	r := Record{SHA256: c.SHA256, Profile: s.deps.Profile}
	job, err := s.send(ctx, tx, c)
	if refused(err) {
		r.State, r.Error = StateFailed, new(err.Error())
		return r, nil
	}
	if err != nil {
		return Record{}, err
	}
	r.State, r.JobID = StatePending, &job.ID
	return r, nil
}

func refused(err error) bool {
	for _, p := range []error{client.ErrInvalidRequest, client.ErrContentTooLarge, client.ErrExtractionTooLarge, client.ErrSubmitConflict, client.ErrUnknownProfile} {
		if errors.Is(err, p) {
			return true
		}
	}
	return false
}

func (s *Service) send(ctx context.Context, tx *sqlate.Tx, c Created) (client.Job, error) {
	kept, err := s.store.upload(ctx, tx, c.SHA256, s.deps.Profile)
	switch {
	case err == nil:
		job, err := s.complete(ctx, kept)
		if !errors.Is(err, client.ErrUploadNotFound) {
			return job, err
		}
	case !errors.Is(err, sql.ErrNoRows):
		return client.Job{}, err
	}
	body, err := s.deps.Items.Open(ctx, c.SHA256)
	if err != nil {
		return client.Job{}, fmt.Errorf("ingest: open content %s: %w", c.SHA256, err)
	}
	defer func() { _ = body.Close() }()
	head, err := io.ReadAll(io.LimitReader(body, SubmitLimit+1))
	if err != nil {
		return client.Job{}, fmt.Errorf("ingest: read content %s: %w", c.SHA256, err)
	}
	if len(head) <= SubmitLimit {
		return s.deps.Bunrei.Submit(ctx, client.Submit{
			ID:        SubmissionID(c.SHA256, s.deps.Profile),
			Profile:   s.deps.Profile,
			Name:      c.Name,
			MediaType: c.MediaType,
			Content:   head,
		})
	}

	tmp, err := os.CreateTemp("", "mikoshi-ingest-*")
	if err != nil {
		return client.Job{}, fmt.Errorf("ingest: spool content %s: %w", c.SHA256, err)
	}
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmp.Name())
	}()
	if _, err := io.Copy(tmp, io.MultiReader(bytes.NewReader(head), body)); err != nil {
		return client.Job{}, fmt.Errorf("ingest: spool content %s: %w", c.SHA256, err)
	}
	if _, err := tmp.Seek(0, io.SeekStart); err != nil {
		return client.Job{}, fmt.Errorf("ingest: spool content %s: %w", c.SHA256, err)
	}
	upload, err := s.deps.Bunrei.Upload(ctx, c.Name, c.MediaType, tmp, client.UploadOptions{Attempts: uploadAttempts, Delay: uploadDelay})
	if err != nil {
		return client.Job{}, err
	}
	if err := s.store.keep(ctx, c.SHA256, s.deps.Profile, upload); err != nil {
		return client.Job{}, fmt.Errorf("ingest: keep upload %s of content %s: %w", upload, c.SHA256, err)
	}
	return s.complete(ctx, upload)
}

func (s *Service) complete(ctx context.Context, upload string) (client.Job, error) {
	return s.deps.Bunrei.CompleteUpload(ctx, client.CompleteUpload{Upload: upload, Profile: s.deps.Profile})
}
