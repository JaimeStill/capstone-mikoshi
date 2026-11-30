package ingest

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
	// failed, or whose follow failed its final attempt. A failed ingest is
	// never resubmitted.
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

// Record is one content's ingest record under one processing profile, as
// the store reads it: the content's SHA-256, the profile, the state, the
// Bunrei job the content was submitted as, nil for a submission Bunrei
// refused, and the refusal, nil for a job.
type Record struct {
	SHA256  string  `json:"sha256"`
	Profile string  `json:"profile"`
	State   State   `json:"state"`
	JobID   *string `json:"job_id"`
	Error   *string `json:"error"`
}
