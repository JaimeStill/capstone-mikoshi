package ingest

import (
	"context"
	"encoding/json"
	"strconv"
	"time"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/correlation"
)

// TypeFollow is the type of the event that puts a follow job on the follow
// queue, its data a [Follow].
const TypeFollow = "mikoshi-work.ingest"

// The events a follow emits, each committed in the transaction of the job
// event that caused it, with that event's id as its causationid, or of a
// follow that failed its final attempt, with the follow job's, and the
// content's SHA-256 as its subject. Their types and their data are public
// API: a consumer in another service binds both.
var (
	// BatchCommitted is the event a committed bunrei.job.batch emits, in
	// the batch's transaction.
	BatchCommitted = event.Define[BatchCommittedData]("mikoshi.content.batch.committed")
	// Ingested is the event an ingest that ends completed emits, at a
	// bunrei.job.completed whose manifest the committed batches match.
	Ingested = event.Define[IngestedData]("mikoshi.content.ingested")
	// IngestEnded is the event an ingest that ends other than completed
	// emits, with its outcome.
	IngestEnded = event.Define[IngestEndedData]("mikoshi.content.ingest.ended")
)

// Retried is the event a retry emits, committed in the retry's
// transaction with the record as the retry leaves it, the content's
// SHA-256 as its subject, and the request's correlation id. Its type and
// its data are public API.
var Retried = event.Define[RetriedData]("mikoshi.content.ingest.retried")

// Recorder is the recorder the layer emits its events through, in the
// follow's own transaction: go-messaging's Runtime.Recorder, which the
// composition root injects.
type Recorder = event.Recorder[*sqlate.Tx]

// Claim records, in the submission's transaction, that the consumer is
// handling the mikoshi.item.created or mikoshi.content.ingest.retried
// event it was bound to, and reports whether this is the first time:
// go-messaging's Claim, which the composition root's consumers hand
// [Service.Submit] and [Service.Resubmit].
type Claim = func(ctx context.Context, tx *sqlate.Tx) (first bool, err error)

func followJob(source string, f Follow, now time.Time) (event.Event, error) {
	data, err := json.Marshal(f)
	if err != nil {
		return event.Event{}, err
	}
	return event.Event{
		ID:              followID(f),
		Source:          source,
		Type:            TypeFollow,
		Subject:         f.SHA256,
		Time:            now,
		DataContentType: "application/json",
		Data:            data,
		Extensions:      map[string]string{correlation.Extension: f.Job},
	}, nil
}

func followID(f Follow) string {
	var from uint64
	if f.From != nil {
		from = *f.From
	}
	switch {
	case f.Retry > 0:
		return f.Job + "@" + strconv.FormatUint(from, 10) + "/" + strconv.Itoa(f.Retry)
	case from > 0:
		return f.Job + "@" + strconv.FormatUint(from, 10)
	}
	return f.Job
}

func raiseCommitted(ctx context.Context, q *event.Queue, f Follow, cause event.Event, seq uint64, digest string, chunks int) {
	data := BatchCommittedData{SHA256: f.SHA256, Profile: f.Profile, Job: f.Job, Sequence: seq, Digest: digest, Chunks: chunks}
	BatchCommitted.Raise(q, f.SHA256, data, correlation.CausedBy(ctx, cause))
}

func raiseIngested(ctx context.Context, q *event.Queue, f Follow, cause event.Event, duration *float64) {
	data := IngestedData{SHA256: f.SHA256, Profile: f.Profile, Job: f.Job, Duration: duration}
	Ingested.Raise(q, f.SHA256, data, correlation.CausedBy(ctx, cause))
}

func raiseEnded(ctx context.Context, q *event.Queue, f Follow, cause event.Event, outcome State, reason string) {
	data := IngestEndedData{SHA256: f.SHA256, Profile: f.Profile, Job: f.Job, Outcome: outcome, Error: reason}
	IngestEnded.Raise(q, f.SHA256, data, correlation.CausedBy(ctx, cause))
}
