// Package ingest is the ingest domain layer: it submits each new content
// Mikoshi stores to Bunrei, the document-processing service, and keeps
// where each content's ingest stands. The unit of ingest is content, a
// blob's SHA-256, under one configured processing profile, which items
// over the same content share.
//
// A durable consumer of mikoshi.item.created, which the composition root
// builds over go-messaging's runtime, hands each created item's content to
// [Service.Submit] with a claim over the inbox. The submission runs in
// one transaction: the claim, so a redelivered event submits nothing;
// the hold on the content's blob row, as an item create takes it, so the
// orphaned blobs' reclaimer waits for the submission and then finds the
// content fresh, and content that is gone submits nothing; the ingest
// record, so content already submitted under the profile submits nothing;
// and, for new content, Bunrei's submission, the record of the job it
// queued, and the job's follow, enqueued on the follow queue under the
// job's ID, so the queue stores a resubmission's follow once. Every
// submission of one content under one profile names the same idempotency
// ID, [SubmissionID], and carries no extraction. Content within Bunrei's
// small-document limit, [SubmitLimit], goes as one Submit; larger content
// is spooled from the object store to a temporary file and goes as
// Bunrei's resumable upload, queued by CompleteUpload.
//
// The follow queue's workers, which the composition root builds over
// go-messaging's runtime under [Follower], hand each follow to
// [Service.Follow], which reads the job's events in order on its subject
// in Bunrei's job stream, from the record's cursor, the stream sequence of
// the last event it handled, so a follower that replaces one that stopped
// resumes where it left off. Each event it acts on commits in one
// transaction that holds the content's blob row, claims the event in the
// inbox, and moves the cursor: an attempt's started resolves the
// embedding space and the chunker its profile names, registering the
// chunker, and moves the record running, or, matching no registered
// space, ends it failed and cancels the job; a batch writes its source
// occurrences, sources, chunks, embeddings, and header, keyed by content
// so a replay adds no row, and raises [BatchCommitted]; and content whose
// blob is gone ends the ingest cancelled and cancels the job. An ingest
// that ends other than completed raises [IngestEnded]. Each event the
// follow raises has the content's SHA-256 as its subject and the job
// event that caused it as its causationid.
//
// An ingest record is one row per content and profile: its [State], the
// Bunrei job, the refusal of a submission Bunrei refused or the reason an
// ingest ended, the follow's cursor, and the space and chunker the job's
// latest attempt resolved to; beside it, one batch header per committed
// batch. A job's record starts pending; a refused submission's is failed,
// and a failed ingest is never resubmitted. A record never leaves a
// terminal state. Content with no record reads as pending. The items
// domain reads each item's state from the records, and its orphaned
// blobs' reclaimer deletes a content's records, and their batch headers,
// with its chunks.
//
// The package's API:
//
//   - [Service], built by [New] over its [Dependencies]:
//     [Service.Submit], the consumer's handler, and [Service.Follow], the
//     follow queue's.
//   - [Created]: what the submission reads of mikoshi.item.created's data.
//   - [Claim]: the inbox claim the consumer hands the submission.
//   - [Follow] and [TypeFollow]: a follow job and its event's type;
//     [Follower]: the follow queue's worker group and inbox consumer.
//   - [BatchCommitted] and [IngestEnded], with [BatchCommittedData] and
//     [IngestEndedData]: the events a follow raises, through a [Recorder].
//   - [Record] and [State], with [StatePending], [StateRunning],
//     [StateCompleted], [StateIncomplete], [StateFailed], and
//     [StateCancelled]: an ingest record and where it stands;
//     [State.Ended] reports a terminal state.
//   - [SubmissionID]: the idempotency ID of a content's submission.
//   - [SubmitLimit]: the most content one Submit carries.
package ingest
