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
// job's ID, so the queue stores a resubmission's follow once. A
// submission carries no extraction. Content within Bunrei's small-document
// limit, [SubmitLimit], goes as one Submit under the content's idempotency
// ID, [SubmissionID], the same for every submission of one content under
// one profile. Larger content is spooled from the object store to a
// temporary file and goes as Bunrei's resumable upload, queued by
// CompleteUpload; the completed upload is the submission's idempotency
// key, kept, committed apart from the submission's transaction, before
// CompleteUpload, so a redelivered submission completes the same upload
// and Bunrei answers the first job. A new upload replaces a kept one only
// when Bunrei no longer holds it.
//
// The follow queue's workers, which the composition root builds over
// go-messaging's runtime under [Follower], hand each follow to
// [Service.Follow], which reads the job's events in order on its subject
// in Bunrei's job stream, from the record's cursor, the stream sequence of
// the last event it handled, so a follower that replaces one that stopped
// resumes where it left off. The record's first follow records the job
// stream's creation time beside the cursor, the stream the cursor's
// sequences belong to, and every follow reads under it: a follow that
// finds the stream deleted or recreated, when it starts or while it reads,
// as a reset of Bunrei's stream leaves it, ends with a permanent error
// that names the stream and is dead-lettered, so the ingest ends failed
// with it rather than reading another stream's sequences. Each event it
// acts on commits in one transaction that holds the content's blob row,
// claims the event in the inbox, and moves the cursor: an attempt's
// started resolves the embedding space and the chunker its profile names,
// registering the chunker, and moves the record running, or, matching no
// registered space, ends it failed and cancels the job; a batch writes its
// source occurrences, sources, chunks, embeddings, and header, keyed by
// content so a replay adds no row, and raises [BatchCommitted]; an output
// of docproc's media metadata on the input part records the content's
// duration, its record fetched from Bunrei; completed tallies the job's
// committed batch headers with Bunrei's client.Tally against the manifest
// it carries, and ends the ingest completed, filling the duration on every
// item over the content and raising [Ingested], or, on a mismatch,
// incomplete, keeping the committed rows; failed and cancelled end it
// failed, with Bunrei's error, and cancelled; and content whose blob is
// gone ends the ingest cancelled and cancels the job. A follow that fails
// its final attempt is dead-lettered, and the follow queue's dead-letter
// workers, under [Exhauster], hand it to [Service.Exhausted]: a follow
// whose deliveries ran out with no error after its record's cursor moved
// past the cursor it started from is enqueued again, to resume from the
// cursor, and any other ends the ingest failed; a repeated dead letter of
// one follow job changes nothing more. An ingest that ends other than
// completed raises [IngestEnded]. Each event the follow raises has the
// content's SHA-256 as its subject and the job event that caused it as its
// causationid, or, for an exhausted follow, the follow job's event.
//
// An ingest record is one row per content and profile: its [State], the
// Bunrei job, the refusal of a submission Bunrei refused or the reason an
// ingest ended, the follow's cursor and the creation time of the job
// stream it belongs to, the space and chunker the job's latest attempt
// resolved to, and the content's duration; beside it, one [Run] for the
// first submission and for each retry, which keeps when each stage came
// and how the run ended, written with the record's own changes; one batch
// header per committed batch; and, while a large content's submission is
// in doubt, the upload it kept, deleted when the record is written or the
// content's blob goes. A job's record starts pending; a refused
// submission's is failed. A record leaves a terminal state only by a
// retry. Content with no record reads as pending. The items domain reads
// each item's state from the records, gives an item created over
// completed content its record's duration, and its orphaned blobs'
// reclaimer deletes a content's records, and their batch headers, with
// its chunks.
//
// What happened to an item's content is served by the group [StoryRoutes]
// builds over a [Reader], whose [Reader.Story] reads the content's record
// and runs. It needs no Bunrei, so it is mounted while ingest is off too.
//
// The layer's route group, built by [Routes], serves the retry of an
// item's ingest, which [Service.Retry] runs in one transaction: it holds
// the content's blob row, as a submission does, locks the ingest record,
// resets a failed, cancelled, or incomplete record to pending, clearing
// its reason and adding one to its retries, and raises [Retried], with
// the content's SHA-256 as its subject. A second durable consumer, of
// mikoshi.content.ingest.retried, hands each retry to
// [Service.Resubmit], which runs under the same claim, blob hold, and
// record lock as a submission and acts on a pending record with a retry.
// A job Bunrei still has queued, running, or completed, on the job stream
// the record's cursor belongs to, is followed again from the cursor,
// under the follow ID <job>@<cursor>/<retries>, which no earlier follow
// of the job took; a completed job only while its completed event lies
// past the cursor. Any other record is submitted again, under
// [SubmissionID] with the record's retries or as a new upload, takes the
// new job with its cursor and stream reset, and keeps its committed rows,
// which the new job's replayed batches add none to but their headers.
//
// The package's API:
//
//   - [JobStream]: Bunrei's job stream as a follow reads it.
//   - [Service], built by [New] over its [Dependencies]:
//     [Service.Submit], the item.created consumer's handler,
//     [Service.Resubmit], the retried consumer's, [Service.Follow], the
//     follow queue's, [Service.Exhausted], its dead letters', and
//     [Service.Retry], the retry route's.
//   - [Reader], a Service's own or one built by [NewReader]: [Reader.Story],
//     which returns a [Story] with its list of [Run]: what happened to an
//     item's content.
//   - [Routes]: the layer's route group, the retry route.
//   - [StoryRoutes]: the route group of the story's read.
//   - [Retried] and [RetriedData]: the event a retry raises, and the
//     ingest state the route answers with; [ErrNoRecord],
//     [ErrNotRetryable], and [StateError]: a retry's refusals.
//   - [Created]: what the submission reads of mikoshi.item.created's data.
//   - [Claim]: the inbox claim each consumer hands its submission.
//   - [Follow] and [TypeFollow]: a follow job and its event's type;
//     [Follower]: the follow queue's worker group and inbox consumer;
//     [Exhauster]: its dead-letter worker group.
//   - [BatchCommitted], [Ingested], and [IngestEnded], with
//     [BatchCommittedData], [IngestedData], and [IngestEndedData]: the
//     events a follow raises, through a [Recorder].
//   - [Record] and [State], with [StatePending], [StateRunning],
//     [StateCompleted], [StateIncomplete], [StateFailed], and
//     [StateCancelled]: an ingest record and where it stands;
//     [State.Ended] reports a terminal state, and [State.Retryable] one a
//     retry takes.
//   - [SubmissionID]: the idempotency ID of a content's submission, and
//     of each retry's resubmission.
//   - [SubmitLimit]: the most content one Submit carries.
package ingest
