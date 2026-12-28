# Ingest

Ingest turns the content Mikoshi stores into the chunks and embeddings that search and the chat's
tools read. The ingest domain, [`domain/ingest`](../domain/ingest), submits each new content to
Bunrei, the document-processing service, follows the job Bunrei runs for it, and commits the job's
result batches into the chunks contract's tables. Its one route retries an ended ingest
([Retry](#retry)), and each item read carries its content's ingest state
([Items](items.md#reads-references-and-covered-items)).

The unit of ingest is content, a blob's SHA-256, under the one processing profile the `ingest`
block names. Items over the same content share one ingest, so a second item over content that is
ingested, in flight, or failed submits nothing; only a retry submits content again
([Retry](#retry)).

## The ingest record

Each content has one ingest record per profile, a row of `ingest`
([`0031_ingest`](../data/migrations/0031_ingest.up.sql), widened by
[`0032_ingest_follow`](../data/migrations/0032_ingest_follow.up.sql),
[`0034_ingest_duration`](../data/migrations/0034_ingest_duration.up.sql),
[`0038_ingest_follow_created`](../data/migrations/0038_ingest_follow_created.up.sql), and
[`0039_ingest_retries`](../data/migrations/0039_ingest_retries.up.sql)). It holds the state, the
Bunrei job, the refusal or the reason the ingest ended, the follow's cursor and the creation time
of the job stream the cursor belongs to, the embedding space and chunker the job's latest attempt
resolved to, the content's duration, and the count of its retries.
[`0037_ingest_job`](../data/migrations/0037_ingest_job.up.sql) indexes its jobs for the event
relay, which finds Mikoshi's jobs by them ([Events](events.md#mikoshis-jobs)). Beside it,
`ingest_batch` ([`0033_ingest_batch`](../data/migrations/0033_ingest_batch.up.sql)) keeps one
header per committed batch, and `ingest_upload`
([`0035_ingest_upload`](../data/migrations/0035_ingest_upload.up.sql)) keeps the upload of a large
content whose submission is in doubt ([Submission](#submission)).

| State | Meaning |
|-------|---------|
| `pending` | Submitted, waiting for the job's first attempt to start; also the state of content with no record |
| `running` | The job is running |
| `completed` | The job completed and its committed batches match its manifest |
| `incomplete` | The job completed and its committed batches do not match its manifest; the committed chunks stay |
| `failed` | Bunrei refused the submission, the job failed, no registered space matches the job's profile, the job stream was deleted or recreated under the follow, or the follow was dead-lettered and not handed off |
| `cancelled` | The job was cancelled, or the content's blob was deleted while the job ran |

The last four states end an ingest. `completed` stays; a retry takes `failed`, `cancelled`, and
`incomplete` back to `pending` ([Retry](#retry)).

## What happened to an item

`GET /api/items/{id}/ingest` tells what happened to the item's content, for as long as the content is
kept, long after the events that told it as it happened have aged out of their streams:

```json
{"sha256": "<sha256>", "profile": "standard@v1", "added_at": "...", "state": "completed", "retries": 1,
 "runs": [
   {"retry": 0, "job_id": "<job>", "queued_at": "...", "started_at": "...", "attempt": 2, "processed_at": "...",
    "ended_at": "...", "outcome": "failed", "error": "the worker crashed", "batches": 3, "chunks": 48},
   {"retry": 1, "job_id": "<job>", "queued_at": "...", "started_at": "...", "attempt": 1, "processed_at": "...",
    "ended_at": "...", "outcome": "completed", "error": null, "batches": 4, "chunks": 61}]}
```

A run is the first submission or one retry, kept as a row of `ingest_run`
([`0042_ingest_run`](../data/migrations/0042_ingest_run.up.sql)) beside the ingest record and written in
the transaction that changes the record, so the two never disagree on an end.

| Member | The stage it tells |
|--------|--------------------|
| `queued_at` | The submission, or the retry's request |
| `started_at`, `attempt` | Bunrei's first start of the job, and the job's latest attempt |
| `batches`, `chunks` | What was committed for the job so far, counted from the batch headers |
| `processed_at` | Bunrei's end of the job; null when the ingest ended without one, as when the submission was refused, no registered space matched, or the follow was dead-lettered |
| `ended_at`, `outcome`, `error` | The end of the ingest, one of the four terminal states, and the reason, null for `completed` |

A member is null until its stage comes. `started_at` and `processed_at` are Bunrei's clock and the
others the database's, so two may stand slightly out of order. A retry that follows its job again has
the job's start, attempt, and batches, the same as the run before it. A finished run never changes: the
follow leaves an event that comes late, twice, or from an earlier job to the record and its run as they
are ([Following a job](#following-a-job)).

The runs are the content's, which items share. `added_at` is the item's own creation, by the clock that
gives `ended_at`: when the last run ended before it, the content was already processed when the item was
added. An item whose content was never submitted has a null `state` and no runs.

The migration gave each record that existed its latest run, with its job and its end, and its
submission's time when it was never retried. A run from before then has no start, and the runs before a
retry are missing.

The read refuses with 400 for a malformed id, 404 for an unknown item, and 503 when the database is
unreachable. Its route is mounted while ingest is off too, unlike the retry's, and tells what was
recorded while it was on; the item's own `ingest` then reads `pending` whatever its record says
([Configuration](#configuration)).

## Submission

The `ingest` consumer, a durable consumer of `mikoshi.item.created` on the `MIKOSHI` stream, hands
every created item's content, whatever the item's type, to `Service.Submit`. The submission runs
in one transaction:

1. It claims the event in go-messaging's inbox, so a redelivered event submits nothing.
2. It holds the content's blob row, as an item create does ([Items](items.md#the-blob-protocol)),
   so the orphaned blobs' reclaimer waits for it. Content whose blob is gone submits nothing.
3. It submits nothing for content that already has a record under the profile.
4. It submits the content to Bunrei with no extraction, records the job `pending`, and enqueues
   the job's follow on the follow queue before the transaction commits.

Content up to 4 MiB, Bunrei's small-document limit, goes as one `Submit` under the idempotency ID
`mikoshi/<profile>/<sha256>`, so Bunrei answers a repeated submission with the first job; a retry's
resubmission adds `/<n>`, its retry's count ([Retry](#retry)). Larger content is spooled from the
bucket to a temporary file and goes as Bunrei's resumable upload. The submission commits the
completed upload's id to `ingest_upload`, in a transaction of its own, before `CompleteUpload`
queues the job, so a redelivered submission completes the same upload and Bunrei answers the first
job; it uploads the content again only when Bunrei no longer holds the upload. A submission Bunrei
refuses as invalid, too large, conflicting, or of an unknown profile is recorded `failed` with the
refusal. Any other error rolls the transaction back, the claim included, and the event's redelivery
submits again.

## Following a job

Each submitted job is followed as a job on Mikoshi's follow queue, a go-messaging NATS work queue
on the stream `MIKOSHI_WORK`, which Mikoshi owns. A follow is enqueued on `mikoshi-work.ingest`
with the Bunrei job's id as its event id, so the queue stores a resubmission's follow once; a
handoff's follow takes `<job>@<cursor>`, and a retry's `<job>@<cursor>/<retries>`. Each
replica runs `ingest.followers` workers, each running one follow at a time.

A follow reads the job's events in order on the job's subject, `bunrei.job.<job>`, in Bunrei's
`BUNREI_JOBS` stream, starting after the record's cursor, the stream sequence of the last event
it handled. Each event it acts on commits in its own transaction, which holds the content's blob
row and the quiesce gate, locks the record, claims the event in the inbox, and moves the cursor.
A record that has ended since the follow began, or that names another job, ends the follow before
it claims anything, so a stale follow leaves the event to the follow a retry enqueues. A
redelivered event moves only the cursor, and an event at or behind the cursor is skipped. While a
follow runs, its worker extends the delivery. When a replica dies or drains mid-job, the queue
redelivers the follow once `ack_wait` passes with no extension, and another follower resumes from
the cursor, committing the rows and events an uninterrupted run would.

A cursor's sequences name events only in the `BUNREI_JOBS` stream they were read from, so the
record keeps that stream's creation time beside the cursor, in `follow_created`, to the
microsecond. The record's first follow reads the creation time from the stream's info and records
it before it reads an event. Every follow, a resumed one included, takes the stream as the same
while its info's creation time matches the recorded one to the microsecond. A follow that finds
`BUNREI_JOBS` deleted or recreated, at its start (as after a Mikoshi restart following
`stack:reset`) or while it reads, ends with an error naming the stream, marked permanent, so
the follow is dead-lettered at once. The `ingest-exhausted` worker then ends the ingest `failed`,
keeping that error as the record's reason and in its `mikoshi.content.ingest.ended`.

| Bunrei event | What the follow does |
|--------------|----------------------|
| `bunrei.job.started` | Resolves the registered embedding space whose capability, served model, settings, and dimensions match the attempt's profile, and the chunker its splitter names, registering a new chunker; moves the record `running`. No matching space ends the ingest `failed`, writes no batch, and cancels the job |
| `bunrei.job.batch` | Commits the batch ([Committing a batch](#committing-a-batch)) |
| `bunrei.job.output` | For docproc's media metadata of the input part, fetches the output record with `GetOutput` and records the content's duration when it gives one |
| `bunrei.job.completed` | Tallies the job's committed batch headers, every attempt's in sequence order, with Bunrei's `client.Tally`, and compares the result with the event's manifest: a match ends the ingest `completed` and fills the duration on every item over the content; a mismatch ends it `incomplete` |
| `bunrei.job.failed` | Ends the ingest `failed`, with Bunrei's error |
| `bunrei.job.cancelled` | Ends the ingest `cancelled` |

The follow reads past every other event. Content whose blob is gone when an event arrives ends
the ingest `cancelled` and cancels the job. A follow that fails its final attempt, after
`max_deliver` deliveries spaced by `backoff`, or that meets event data that does not decode, is
dead-lettered to `mikoshi-work.dead`, and the `ingest-exhausted` dead-letter worker takes it.

Each follow job carries `from`, the record's cursor when it was enqueued: 0 for a submission's
follow. A replica that drains mid-job, as at each Mikoshi restart, returns the follow to the queue
with no error, which still spends one of its `max_deliver` deliveries, so a long job can run out
of deliveries while it progresses. A dead letter whose last attempt returned no error, and whose
record's cursor has moved past its `from`, is handed off: the follow is enqueued again under the
event id `<job>@<cursor>`, with `from` the cursor, and resumes from it while the ingest stays
`running`. Any other dead letter, one whose last attempt errored or whose follow made no progress,
ends the ingest `failed`, so a follow that crashes without progress still ends. A follow job
enqueued before `from` existed is taken to have made no progress. A dead letter whose record has
ended or names another job, as a retry leaves it, changes nothing. The worker claims each dead
letter in the inbox under `ingest-exhausted`, keyed on the follow job's id, so one redelivered
after it was handled, however late, enqueues no second follow and ends nothing.

## Committing a batch

A batch commits in one transaction, which writes:

- the batch's source occurrences, keyed by the content's SHA-256 as their input, an empty parent
  or location stored as NULL;
- its sources, each with its stage's name, version, and configuration hash all present or all
  NULL;
- its chunks, under the chunker the attempt resolved;
- its embeddings in the resolved space, each a vector or the error the embedding endpoint
  returned;
- its header in `ingest_batch`: the job, the batch's `jobsequence`, digest, and chunk count;
- the record's cursor;
- one `mikoshi.content.batch.committed` event.

Each row is kept when a row with its key exists, so a batch a resumed attempt replays adds no
row. A stored embedding error is the one exception: a later vector replaces it.

## Duration

The duration, in seconds, comes from docproc's media metadata of the input part and is stored on
the ingest record. A completion that matches its manifest copies it to every item over the
content in its own transaction. An item created later over completed content carries it from
creation, in its read and in its `mikoshi.item.created`.

## Events

Each event of a follow commits in the transaction of the job event that caused it, with the
content's SHA-256 as its subject. Its `causationid` is the id of that Bunrei event, and its
`correlationid` is the Bunrei event's own, the job's id. An exhausted follow's event is caused by
the follow job's event instead. A retry's event commits in the retry's transaction, with the
content's SHA-256 as its subject and the request's id as its `correlationid`. Every event also
carries the attributes and extensions [Stack](stack.md#messaging) lists.

| Type | When | Data |
|------|------|------|
| `mikoshi.content.batch.committed` | A batch commits | `{"sha256", "profile", "job", "sequence", "digest", "chunks"}` |
| `mikoshi.content.ingested` | The ingest ends `completed` | `{"sha256", "profile", "job", "duration"}`, `duration` absent for content with none |
| `mikoshi.content.ingest.ended` | The ingest ends in any other state | `{"sha256", "profile", "job", "outcome", "error"}`, `outcome` the state it ended in, `job` absent when no job was created, as for a refused resubmission, `error` absent when there is no reason |
| `mikoshi.content.ingest.retried` | A retry resets the record to `pending` | `{"sha256", "profile", "state", "retries"}`, the record after the retry |

A consumer resolves a content event to the items whose SHA-256 is its subject, as the chat's
history tool does ([Chat](chat.md#the-history-tool)).

## Retry

`POST /api/items/{id}/ingest/retry` retries the ingest of the item's content under the profile.
In one transaction it holds the content's blob row, as a submission does, so the orphaned blobs'
reclaimer waits for it; locks the ingest record; resets a `failed`, `cancelled`, or `incomplete`
record to `pending`, clearing its reason and adding one to its `retries`; and emits
`mikoshi.content.ingest.retried`. The job, the cursor and its stream, the space, the chunker,
the duration, and the committed batches stay. A retried refusal is `pending` with no job. The
route answers 202 with the ingest state, the event's data:

```json
{"sha256": "<sha256>", "profile": "standard@v1", "state": "pending", "retries": 1}
```

It refuses with a problem: 400 for a malformed id, 404 for an unknown item or one whose content
has no ingest record, 409 for an ingest that is `pending`, `running`, or `completed`, its `state`
member naming which, and 503 when the database is unreachable. The route is mounted only while
ingest is on.

The `ingest-retry` consumer, a durable consumer of `mikoshi.content.ingest.retried` on the
`MIKOSHI` stream beside `ingest`, hands each retry to `Service.Resubmit`. It runs in one
transaction under the same claim, blob hold, and record lock as a submission, so a redelivered
event acts once, and it acts only on a `pending` record with a retry. It reads the record's job
with Bunrei's `GetJob` and either follows the job again or resubmits the content:

- **Follow again.** A job Bunrei has `queued`, `running`, or `completed`, on the job stream the
  record's cursor belongs to, is followed again from the cursor: the record goes `running`, its
  cursor and stream kept, and the job's follow is enqueued with `from` at the cursor and `retry`
  at the record's retries, under the follow ID `<job>@<cursor>/<retries>`. No earlier follow of
  the job took that ID, so the follow queue's 2-minute deduplication can't drop it, as it would
  a retry soon after a stalled follow failed at the same cursor. A completed job's stored events
  carry the follow to `completed` and its tally without the document running again. A completed
  job is followed again only while its subject holds an event past the cursor: one whose
  completed event the follow already handled, as an `incomplete` ingest's was, is resubmitted.
- **Resubmit.** A record with no job, a job Bunrei failed, cancelled, or no longer holds, or a
  job on a replaced stream is submitted again as a submission submits it, under the name and
  media type of the content's first item. Small content goes as one `Submit` under
  `mikoshi/<profile>/<sha256>/<n>`, `n` the record's retries, so each retry queues a job of its
  own and Bunrei answers a repeated one with its first job; large content goes as a new
  resumable upload. The record takes the new job, `pending`, with its cursor at 0 and its stream
  unrecorded. The committed rows stay: batch rows are keyed by content, so the new job's replayed
  batches add none but their headers, and its tally reads only its own headers. A resubmission
  Bunrei refuses ends the record `failed` with the refusal and emits
  `mikoshi.content.ingest.ended`.

Content whose blob, or every item over it, is gone by then ends the ingest `cancelled`, with
`mikoshi.content.ingest.ended`.

## Reset and reclamation

A database reset clears the ingest records with the rest of Mikoshi's tables
([Admin](admin.md)). The orphaned blobs' reclaimer deletes a content's ingest records under every
profile, with their runs and batch headers, along with its chunks; a blob's deletion takes its kept upload
by cascade ([Items](items.md#reclamation)).

## Configuration

The `ingest` block sets how Mikoshi ingests:

| Field | Default | Meaning |
|-------|---------|---------|
| `profile` | `standard@v1` | The Bunrei processing profile every submission names, of the form `<name>@v<version>` |
| `followers` | 8 | The most follows one replica runs at once |
| `max_deliver` | 5 | The attempts on one follow |
| `ack_wait` | 30s | How long a follow's delivery lasts with no successful extension |
| `backoff` | 30s, 2m, 10m | The wait after each failed attempt, the last repeated |
| `nats_queue` | stream `MIKOSHI_WORK`, subject `mikoshi-work.ingest`, dead letters `mikoshi-work.dead`, owner | The follow queue |

The `bunrei` block sets how Mikoshi reaches Bunrei: `base_url`, the absolute `http` or `https`
URL Bunrei's API routes hang from, and `nats`, Bunrei's job stream, `BUNREI_JOBS` with the prefix
`bunrei.job` by default, which Mikoshi binds as a consumer. Startup refuses a `nats` block that
sets `owner`, since Bunrei owns the stream.

The overrides are `MIKOSHI_INGEST_PROFILE`, `MIKOSHI_INGEST_FOLLOWERS`,
`MIKOSHI_INGEST_MAX_DELIVER`, `MIKOSHI_INGEST_ACK_WAIT`, `MIKOSHI_INGEST_BACKOFF` (a
comma-separated list of durations), `MIKOSHI_BUNREI_BASE_URL`, and go-messaging's provider
variables under `MIKOSHI_INGEST_NATS_QUEUE_` and `MIKOSHI_BUNREI_NATS_`, such as
`MIKOSHI_BUNREI_NATS_URL`. Startup refuses a profile of another form, `followers` or
`max_deliver` below 1, an `ack_wait` that is not positive, and a negative backoff. A changed
`ack_wait` or `max_deliver` also refuses startup, with go-messaging's "consumer already exists",
while the queue's consumer exists.

With no `base_url`, ingest is off: startup logs it, nothing is submitted, and every item reads
`ingest: pending`, while [what happened to an item](#what-happened-to-an-item) is still read. `/readyz` lists `ingest submitter`, `ingest followers`, and `ingest exhauster`
either way; with ingest off they run nothing. The local overlay turns ingest on against the
development stack's Bunrei, setting `base_url` to `http://127.0.0.1:8082/api` and `nats.url` to
`nats://127.0.0.1:4228` ([Stack](stack.md#bunrei-in-the-development-stack)).

## Testing

The integration tier runs ingest through the service process against a fake Bunrei,
[`integration/bunrei.go`](../integration/bunrei.go), which serves the client's routes over HTTP
while the harness appends Bunrei-shaped events to a `BUNREI_JOBS` stream it owns. Its cases cover
redelivery, replayed attempts, a manifest mismatch, content deleted mid-job, an unregistered space,
Bunrei's failure and cancellation, a follower stopped mid-job, a service process killed with SIGKILL
mid-job (Linux only), a follow's handoff after its deliveries run out, large-content upload, ingest
off, the retry route's states, each stage and end of a run and the late, repeated, and out-of-order
events that leave it, and the `ingest-retry` consumer following a running or completed job
again and resubmitting a failed or refused one under `/<n>`. The client's live tier cancels a
running job through Bunrei's CancelJob and retries the ingest from the item view, where the
resubmitted job ends `completed` ([README](../web/README.md#the-live-tier)).

`TestIngest_LiveBunreiLandsTheStandardProfileInSpaceOne` runs only when
`MIKOSHI_INTEGRATION_BUNREI` names a running Bunrei's API base URL, such as the development
stack's `http://127.0.0.1:8082/api` ([Stack](stack.md#bunrei-in-the-development-stack)), and
skips otherwise; `mise run integration` leaves it unset. It then requires
`MIKOSHI_INTEGRATION_BUNREI_NATS`, the NATS server Bunrei appends its job events to, such as the
development stack's `nats://127.0.0.1:4228`, and `MIKOSHI_INTEGRATION_EMBEDDING`, the embedding
endpoint ([Secrets](secrets.md#the-live-embedding-test)). It uploads a document, waits for its
ingest to complete, and expects every chunk text embedded in space 1 and a semantic search hit
on it. When `MIKOSHI_INTEGRATION_LOAD` names a directory, it also loads each file there as an
item and waits for every ingest to end. It logs space 1's row count, the nearest-neighbour plan
at search's default depth, and one history call's scan length and time.

`mise run ingest:live` proves ingest end to end against the running development stack and a
running `mise run serve`, starting neither, and `mise run check` never runs it. It fails naming
`mise run stack:up` unless Bunrei's `/readyz` at `BUNREI_URL` (`http://127.0.0.1:8082` unless set)
answers 200, and naming `mise run serve` unless Mikoshi's `/readyz` at `MIKOSHI_URL`
(`http://127.0.0.1:8080` unless set) answers. It then creates a JSON record unique to the run and
reads the item every `INGEST_POLL` seconds (5 unless set) until its ingest leaves `pending` and
`running`, for at most `INGEST_TIMEOUT` seconds (300 unless set), printing each state change. It
passes only when the ingest ends `completed`, fails naming the state it ended in or the timeout
otherwise, and deletes the item it created either way.
