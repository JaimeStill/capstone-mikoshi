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
	"github.com/standards-lab/sqlate"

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
// content to Bunrei under one processing profile, and the ingest records
// that keep where each content's ingest stands.
type Service struct {
	store   *store
	items   *items.Service
	bunrei  *client.Client
	profile string
}

// New constructs the service over the database the domains share, the
// items service whose blobs it submits, bunrei, the client of Bunrei's
// API, and profile, the processing profile every submission names.
// Construction compiles and binds the statements and performs no I/O.
func New(db *data.Database, content *items.Service, bunrei *client.Client, profile string) *Service {
	return &Service{store: newStore(db), items: content, bunrei: bunrei, profile: profile}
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
// extraction, under [SubmissionID]: content within [SubmitLimit] as one
// Submit, larger content spooled to a temporary file and sent as Bunrei's
// resumable upload, then queued by CompleteUpload. The job Bunrei queues
// is recorded pending; a submission Bunrei refuses as invalid, too large,
// conflicting, or of an unknown profile is recorded failed with the
// refusal, and never resubmitted. Any other error rolls everything back,
// the claim included, for the event's redelivery to submit again. Created
// data whose SHA-256 is not 64 lowercase hex digits is refused with
// event.Permanent.
func (s *Service) Submit(ctx context.Context, c Created, claim Claim) error {
	if !hexSHA256.MatchString(c.SHA256) {
		return event.Permanent(fmt.Errorf("ingest: item %s: sha256 %q is not 64 lowercase hex digits", c.ID, c.SHA256))
	}
	_, err := s.store.db.Transact(ctx, func(tx *sqlate.Tx) (struct{}, error) {
		first, err := claim(ctx, tx)
		if err != nil || !first {
			return struct{}{}, err
		}
		held, err := s.items.Hold(ctx, tx, c.SHA256)
		if err != nil || !held {
			return struct{}{}, err
		}
		_, err = s.store.find(ctx, tx, c.SHA256, s.profile)
		if !errors.Is(err, sql.ErrNoRows) {
			return struct{}{}, err
		}
		r, err := s.submit(ctx, c)
		if err != nil {
			return struct{}{}, err
		}
		return struct{}{}, s.store.record(ctx, tx, r)
	}, nil)
	return err
}

func (s *Service) submit(ctx context.Context, c Created) (Record, error) {
	r := Record{SHA256: c.SHA256, Profile: s.profile}
	job, err := s.send(ctx, c)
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

func (s *Service) send(ctx context.Context, c Created) (client.Job, error) {
	body, err := s.items.Open(ctx, c.SHA256)
	if err != nil {
		return client.Job{}, fmt.Errorf("ingest: open content %s: %w", c.SHA256, err)
	}
	defer func() { _ = body.Close() }()
	head, err := io.ReadAll(io.LimitReader(body, SubmitLimit+1))
	if err != nil {
		return client.Job{}, fmt.Errorf("ingest: read content %s: %w", c.SHA256, err)
	}
	if len(head) <= SubmitLimit {
		return s.bunrei.Submit(ctx, client.Submit{
			ID:        SubmissionID(c.SHA256, s.profile),
			Profile:   s.profile,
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
	upload, err := s.bunrei.Upload(ctx, c.Name, c.MediaType, tmp, client.UploadOptions{Attempts: uploadAttempts, Delay: uploadDelay})
	if err != nil {
		return client.Job{}, err
	}
	return s.bunrei.CompleteUpload(ctx, client.CompleteUpload{Upload: upload, Profile: s.profile})
}
