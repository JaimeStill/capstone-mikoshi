package ingest

import "time"

// State is where one content's ingest under one processing profile stands.
type State string

const (
	// StatePending is content not yet submitted, or submitted and waiting
	// for its job's first attempt to start.
	StatePending State = "pending"
	// StateRunning is content whose job is running.
	StateRunning State = "running"
	// StateCompleted is content whose job completed with every result
	// batch committed.
	StateCompleted State = "completed"
	// StateIncomplete is content whose job completed with committed
	// batches that do not add up to its manifest.
	StateIncomplete State = "incomplete"
	// StateFailed is content whose submission Bunrei refused, whose job
	// failed, or whose follow failed its final attempt.
	StateFailed State = "failed"
	// StateCancelled is content whose job was cancelled.
	StateCancelled State = "cancelled"
)

// Created is what the submission reads of mikoshi.item.created's data:
// the created item's id, and the SHA-256, name, and media type of its
// content, which the content's submission carries.
type Created struct {
	ID        string `json:"id"`
	SHA256    string `json:"sha256"`
	Name      string `json:"name"`
	MediaType string `json:"media_type"`
}

// Ended reports whether s is terminal: completed, incomplete, failed, or
// cancelled. A record leaves a terminal state only by a retry, which
// [State.Retryable] permits.
func (s State) Ended() bool {
	return s == StateCompleted || s == StateIncomplete || s == StateFailed || s == StateCancelled
}

// Retryable reports whether a record in s may be retried: failed,
// cancelled, or incomplete.
func (s State) Retryable() bool {
	return s == StateFailed || s == StateCancelled || s == StateIncomplete
}

// Record is one content's ingest record under one processing profile, as
// the store reads it: the content's SHA-256, the profile, the state, the
// Bunrei job the content was submitted as, nil for a submission Bunrei
// refused, and the refusal or the reason the ingest ended, nil for none.
// Cursor is the stream sequence of the last job event the follow handled,
// 0 before the first, and Created is the creation time, in UTC, of the
// job stream those sequences belong to, nil before the first follow
// records it; Space and Chunker are the embedding space and the
// chunker the job's latest attempt resolved to, nil until one starts.
// Duration is the content's duration in seconds, as docproc's media
// metadata of the input part gives it, nil for content with none or
// before the follow handles it. Retries is the count of the record's
// retries.
type Record struct {
	SHA256   string     `json:"sha256"`
	Profile  string     `json:"profile"`
	State    State      `json:"state"`
	JobID    *string    `json:"job_id"`
	Error    *string    `json:"error"`
	Cursor   uint64     `json:"follow_cursor"`
	Created  *time.Time `json:"follow_created"`
	Space    *int       `json:"space"`
	Chunker  *int       `json:"chunker"`
	Duration *float64   `json:"duration"`
	Retries  int        `json:"retries"`
}

// Run is one run of a content's ingest, the first submission's or one
// retry's, as the read presents it: Retry, 0 for the first submission's;
// the Bunrei job, nil before one is queued and for a submission Bunrei
// refused; and when each stage came, nil for one that hasn't, or that was
// not recorded, as in the runs from before the runs were kept. QueuedAt is
// when the submission or the retry was made; StartedAt when Bunrei first
// started the job, and Attempt the job's latest attempt; ProcessedAt when
// Bunrei ended the job; and EndedAt when the ingest ended, every batch
// committed for a completed one, with its Outcome, a terminal [State], and
// the reason, nil for a completed one. StartedAt and ProcessedAt are
// Bunrei's times and the others the database's. Batches and Chunks count
// what was committed for the job, by every run that followed it. The json
// tags are the scan contract.
type Run struct {
	Retry       int        `json:"retry"`
	JobID       *string    `json:"job_id"`
	QueuedAt    *time.Time `json:"queued_at"`
	StartedAt   *time.Time `json:"started_at"`
	Attempt     *int       `json:"attempt"`
	ProcessedAt *time.Time `json:"processed_at"`
	EndedAt     *time.Time `json:"ended_at"`
	Outcome     *State     `json:"outcome"`
	Error       *string    `json:"error"`
	Batches     int        `json:"batches"`
	Chunks      int        `json:"chunks"`
}

// Story is what happened to the content of one item, as the read of an
// item's ingest presents it: the content's SHA-256, the processing
// profile, AddedAt, the item's own creation, the ingest's state, nil when
// the content was never submitted under the profile, the record's
// retries, and its runs, the first first. The ingest is the content's,
// which items share: a run whose EndedAt is before AddedAt had ended when
// the item was added, both times the database's.
type Story struct {
	SHA256  string    `json:"sha256"`
	Profile string    `json:"profile"`
	AddedAt time.Time `json:"added_at"`
	State   *State    `json:"state"`
	Retries int       `json:"retries"`
	Runs    []Run     `json:"runs"`
}

// Follow is the data of a follow job on the follow queue, [TypeFollow]:
// the content's SHA-256, the processing profile it was submitted under,
// the Bunrei job whose events the follow reads, and From, the record's
// cursor when the follow job was enqueued: 0 for a submission's follow,
// the cursor a handoff resumes from for a follow [Service.Exhausted]
// hands off, and the cursor a retry follows the job again from. Retry is
// the record's retries when a retry followed the same job again, 0 for a
// submission's follow, and a handoff keeps its follow's. A follow job
// enqueued before From existed decodes with it nil, and is taken to have
// made no progress.
type Follow struct {
	SHA256  string  `json:"sha256"`
	Profile string  `json:"profile"`
	Job     string  `json:"job"`
	From    *uint64 `json:"from,omitempty"`
	Retry   int     `json:"retry,omitempty"`
}

// BatchCommittedData is the data of [BatchCommitted]: the content's
// SHA-256 and processing profile, the Bunrei job, and the committed
// bunrei.job.batch event's jobsequence, batchdigest, and batchchunks.
type BatchCommittedData struct {
	SHA256   string `json:"sha256"`
	Profile  string `json:"profile"`
	Job      string `json:"job"`
	Sequence uint64 `json:"sequence"`
	Digest   string `json:"digest"`
	Chunks   int    `json:"chunks"`
}

// IngestedData is the data of [Ingested]: the content's SHA-256 and
// processing profile, the Bunrei job, and the content's duration in
// seconds, absent for content with none.
type IngestedData struct {
	SHA256   string   `json:"sha256"`
	Profile  string   `json:"profile"`
	Job      string   `json:"job"`
	Duration *float64 `json:"duration,omitempty"`
}

// RetriedData is the data of [Retried], and the ingest state a retry
// answers with: the content's SHA-256 and processing profile, and the
// record's state and retries after the retry.
type RetriedData struct {
	SHA256  string `json:"sha256"`
	Profile string `json:"profile"`
	State   State  `json:"state"`
	Retries int    `json:"retries"`
}

// IngestEndedData is the data of [IngestEnded]: the content's SHA-256 and
// processing profile, the Bunrei job, empty when no job was created, the
// outcome the ingest ended with, a terminal [State] other than completed,
// and the reason it ended there.
type IngestEndedData struct {
	SHA256  string `json:"sha256"`
	Profile string `json:"profile"`
	Job     string `json:"job,omitempty"`
	Outcome State  `json:"outcome"`
	Error   string `json:"error,omitempty"`
}
