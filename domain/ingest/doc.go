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
// and, for new content, Bunrei's submission and the record of the job it
// queued. Every submission of one content under one profile names the
// same idempotency ID, [SubmissionID], and carries no extraction. Content
// within Bunrei's small-document limit, [SubmitLimit], goes as one Submit;
// larger content is spooled from the object store to a temporary file and
// goes as Bunrei's resumable upload, queued by CompleteUpload.
//
// An ingest record is one row per content and profile: its [State], the
// Bunrei job, and, for a submission Bunrei refused, the refusal. A job's
// record starts pending; a refused submission's is failed, and a failed
// ingest is never resubmitted. Content with no record reads as pending.
// The items domain reads each item's state from the records, and its
// orphaned blobs' reclaimer deletes a content's records with its chunks.
//
// The package's API:
//
//   - [Service], built by [New]: [Service.Submit], the consumer's handler.
//   - [Created]: what the submission reads of mikoshi.item.created's data.
//   - [Claim]: the inbox claim the consumer hands the submission.
//   - [Record] and [State], with [StatePending], [StateRunning],
//     [StateCompleted], [StateIncomplete], [StateFailed], and
//     [StateCancelled]: an ingest record and where it stands.
//   - [SubmissionID]: the idempotency ID of a content's submission.
//   - [SubmitLimit]: the most content one Submit carries.
package ingest
