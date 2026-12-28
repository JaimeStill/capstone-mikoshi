# Items

An item is Mikoshi's unit of work that contexts hold: a file from a completed upload, a record
from posted JSON, or an analysis, content the chat derived ([Analyses](#analyses)). The items
domain, [`domain/items`](../domain/items), creates and reads items, deletes them, places them in
contexts, and serves them under `/api/items` and `/api/contexts/{id}/items`. The uploads in
progress belong to [`domain/uploads`](../domain/uploads).

## The model

- A blob is content-keyed bytes: one row per SHA-256 in the `blob` table, its object at
  `sha256/<hex>` in the bucket. Items with the same content share one blob.
- An item is a named entry pointing at a blob. It keeps its type (`file`, `record`, or
  `analysis`), name, media type, the content's SHA-256 and size, docproc's route and kind for the
  content, and the content's duration, which [ingest](ingest.md#duration) fills.
- An analysis keeps its origin in a row of its own, deleted with its item by cascade.
- A reference places an item in an explicit context. One item may be referenced in many
  contexts.
- [Ingest](ingest.md) links a blob's SHA-256 to its chunks, through the chunks contract's source
  occurrences, keyed by content, and keeps one ingest record per content and processing
  profile.

```text
upload session ──completes──▶ blob ◀── item ◀── reference ──▶ context
  (temporary)                 sha256/<hex>
```

The tables are `upload` and `upload_chunk` ([`0009_upload`](../data/migrations/0009_upload.up.sql),
[`0010_upload_chunk`](../data/migrations/0010_upload_chunk.up.sql)), `blob`
([`0011_blob`](../data/migrations/0011_blob.up.sql)), `item`
([`0012_item`](../data/migrations/0012_item.up.sql)), `context_item`
([`0013_context_item`](../data/migrations/0013_context_item.up.sql)), and `analysis`
([`0019_analysis`](../data/migrations/0019_analysis.up.sql), widened by
[`0025_analysis_bound`](../data/migrations/0025_analysis_bound.up.sql) and
[`0029_analysis_subagent`](../data/migrations/0029_analysis_subagent.up.sql)).
[`0018_item_analysis`](../data/migrations/0018_item_analysis.up.sql) widens the item types to
`analysis`, and its down is refused while analysis items exist. An item names its blob by a foreign
key that does not cascade, so a blob an item names is never deleted.
[`0036_item_file`](../data/migrations/0036_item_file.up.sql) makes each content and name unique
among the file items. It fails on a development database that already holds two file items with one
content and name; Mikoshi isn't deployed, so such a database is reset with `mise run stack:reset`
rather than repaired.

## Uploads and files

A file arrives as a resumable upload under `/api/uploads`, served by go-web-sdk's `upload`
handler, which implements draft-ietf-httpbis-resumable-upload-16: a `POST` creates the upload,
carrying the whole file's SHA-256 in a `Repr-Digest`, and `HEAD`, `PATCH`, and `DELETE` on
`/api/uploads/{id}` read its offset, append to it, and cancel it. The `uploads` configuration
block sets an upload's `lifetime` from its creation (24h by default) and the `max_append_size`,
the most content one creation or append carries (4 MiB by default), which the handler announces
and enforces. An upload past its lifetime answers 404.

The upload store keeps each upload in PostgreSQL until it completes: its metadata, offset, and
running hash state in an `upload` row, and its content as `upload_chunk` rows of `bytea`, keyed
by offset, so every replica serving one upload shares it. Two appends at one offset are settled
by a conditional update of the offset: one commits, and the other is answered 409.

When the last append completes the file and its SHA-256 matches the creation's, the handler
hands it to the items domain's completion, which creates the file item and answers 201 with the
item and a `Location` of `/api/items/{id}`; the handler then deletes the upload and its chunks.
The completion routes the content with docproc's `route` package, by its signature, file name,
and media type, and keeps the route and kind on the item. From the same reading of the content, it
types the upload with that package's `MediaType`, by the content's signature and the file name.
The item and its `mikoshi.item.created` event carry the type docproc gives, whatever type the
upload was created with: a `.one` created with no type is `application/onenote`, a `.msg` is
`application/vnd.ms-outlook`, and a `.heic` whose major brand is `heic` is `image/heic`. When
docproc gives `application/octet-stream`, meaning it can't type the content, the type the upload
was created with stands. The handler creates an upload that has no `Content-Type` as
`application/octet-stream`. A completion that matches an existing item returns that item as it
is, and records, analyses, and stored items aren't re-typed.

The completion is idempotent on the upload's id, which the item keeps under a unique constraint,
so a repeated or overlapping completion answers with the item the first created. A completion
that fails keeps the upload, so the client may repeat the completing request.

A file item's identity is its content and name. When another upload's file item has the
completion's SHA-256 and name, the completion answers 200 with that item and its `Location`,
creates no item, and emits no event, and the handler deletes the upload as it does after a 201.
The completion looks for the match in the transaction that would create the item. That
transaction holds the content's blob row, so completions over one content take turns. If a create
the lookup missed violates the unique index on the file items' SHA-256 and name
([`0036_item_file`](../data/migrations/0036_item_file.up.sql)), the completion answers with the
existing item instead. The same content under another name is an item of its own, over the same
blob.

## Records

`POST /api/items` creates a record from a JSON body, named by the file name of its
`Content-Disposition`. The body is stored byte for byte as an `application/json` blob, by the
same protocol and at the same key as a file's content, and routed as a file is. The body is
bounded by `uploads.max_append_size`, and its connection deadlines follow the server's
`transfer_rate`. It answers 201 with the item and a `Location` of `/api/items/{id}`. A record is
idempotent on nothing: two posts create two items, over one blob when their content is the
same.

## Analyses

An analysis is an item whose content a caller derived: a chat turn's saved answer
([Chat](chat.md#saving-an-answer)), Markdown the main agent saves with a saved answer's origin
([Chat](chat.md#saving-an-analysis-from-the-model)), an extraction ([Chat](chat.md#extraction)),
or a bound analysis, a sub-agent's answer over another context ([Chat](chat.md#sub-agents)).
`items.Service.CreateAnalysis` takes the name, the media type, and the origin from its caller. It
stores the content as a record's is, by the blob protocol at `sha256/<hex>`, and routes it with
docproc as a file's is. An analysis is idempotent on nothing.

An analysis's origin records what produced its content. It is one `analysis` row per analysis,
which a check holds to one of three kinds:

| Field | Saved answer | Extraction | Bound analysis |
|-------|--------------|------------|----------------|
| `context_id` | The context the session belongs to | The context whose items it read | The context of the session that called the tool |
| `target_context_id` | Absent | Absent | The context the sub-agent ran over |
| `session_id` | The session | The session whose agent called the tool | The session whose agent called the tool |
| `turn_seq` | The turn's number, the calling turn's for `save_analysis` | Absent | Absent |
| `model` | The turn's served model | The extraction call's served model | The sub-agent's served model |
| `system_prompt` | The agent's system prompt | Absent | The agent's system prompt |
| `messages` | The person's messages the answer answered, as strings | Absent | Absent |
| `instruction` | Absent | What to extract | What the sub-agent was asked |
| `schema` | Absent | The JSON Schema its output follows | Absent |
| `citations` | The handles the answer, or the saved Markdown, cites | One handle per chunk it sent | The handles the answer cites, resolved over the sub-agent's session |
| `approval` | Absent | Absent | `{"decision_id", "decided_at", "request_id"}`, absent when a rule allowed the call |
| `subagent_session_id` | Absent | Absent | The child session whose sub-agent answered |
| `continues` | Absent | Absent | The sub-agent's previous analysis, when a relayed message resumed it; absent on its first answer and when it had saved none |

Each citation is `{"handle", "occurrences"}`, in the shape of the chat's
[citations](chat.md#citations). An approval names the response that approved the call
([Chat](chat.md#the-decisions)), when it was decided, and the request that carried it,
`request_id` absent when the request had none; it names no approver until requests carry an
identity. A sub-agent's answers share its `subagent_session_id`, and each resumed answer's
`continues` names the one before it ([Chat](chat.md#relay-stop-and-resume)). The contexts,
sessions, continued analysis, and cited items are plain values with no foreign key, so the
analysis outlives its sessions, its contexts, and the items it names. The down of
`0025_analysis_bound` fails while a bound analysis exists.

The create first resolves the context the analysis belongs in, a bound analysis's target and
any other analysis's context, refusing an unknown one. It then creates the item, inserts the
origin, and, when that context is explicit, places the analysis in it by reference, all in the
item's transaction. Under a query context it places nothing, and the analysis is reached through
the items read. A context deleted before the placing refuses the create.

## Reads, references, and covered items

An item reads as its `id`, `type`, `name`, `media_type`, `sha256`, `size`, `route`, `kind` (null
when no signature names one), `duration` (in seconds, null until the content's ingest completes with
one; [Ingest](ingest.md#duration)), `created_at`, and `ingest`, the content's ingest state under the
configured profile: `pending`, `running`, `completed`, `incomplete`, `failed`, or `cancelled`
([Ingest](ingest.md#the-ingest-record)), and `contexts`, the ids of the explicit contexts the item
is placed in by reference. `contexts` lists the earliest reference first, orders references made at
the same time by context id, and is `[]` for an item placed in none; each read aggregates it from
`context_item` in the item's own query. The creates' responses carry `ingest` and `contexts` too.
Content with no ingest record, or a service with ingest off, reads `pending`. A created item's
`contexts` is empty, except an analysis's, which names the context the create placed it in.
`GET /api/items/{id}` adds an analysis's `origin`; the paged reads leave it out. The paged reads, of
every item and of the items a context covers, return items in creation order, take `page` and `size`
or the `cursor` the previous page returned, and refuse `sort` and `filter`.
`GET /api/items?sha256=<hex>` narrows the read of every item to the items over one content, by its
SHA-256 in 64 lowercase hex digits, through the item table's index on it
([`content.sql`](../domain/items/statements/content.sql)), and answers an empty page for content no
item holds; the signal-flow view names a job's file by it
([Client](client.md#the-signal-flow-view)).

`GET /api/items/{id}/content` serves the bytes of the item's blob, for a file, a record, or an
analysis alike, through go-web-sdk's `WriteObject`. The response carries the item's media type,
its size as `Content-Length`, its SHA-256 as a strong `ETag`,
`X-Content-Type-Options: nosniff`, `Cache-Control: private, no-cache`, and a
`Content-Disposition` that makes it a download named by the item. A request whose
`If-None-Match` matches the `ETag` answers 304 with no body, and `HEAD` answers the headers alone.
The server sets the connection's write deadline from its `transfer_rate` and the content's size.

`PUT /api/contexts/{id}/items/{item}` places an item in an explicit context, and `DELETE` on the
same path withdraws it. Both answer 204 whether or not the reference was in place before. `GET` on
the same path reads the reference: 204 when the item is placed in the context by reference, and 404
when it is not, including when the context or the item is unknown. An item a query context selects
is not placed in it, so the read answers 404 for it. A query context's contents are what its filter
selects, so a reference to one is refused with a 409. A reference reads its context before it
writes, writes in a transaction of its own so its event commits with it ([Events](#events)), and
takes no tree lock: a context's kind never changes, a context deleted between the read and the write
fails the reference's foreign key, and one deleted after takes its references with it by cascade.

`GET /api/contexts/{id}/items` pages the items a context covers: the items referenced in every
explicit context of its subtree, the context included, and the items each query context of the
subtree selects from every item, each item once. A query context's filter is evaluated over the
projection that reads every item, whose field contract is `route` and `kind` (text) and `duration`
(a number). The composition root hands that contract to the contexts domain, which refuses a filter
naming any other field when the context is created ([Contexts](contexts.md#filters)).

## Deleting an item

`DELETE /api/items/{id}` deletes the item and its references in one transaction and answers 204. The
transaction first moves its blob's `updated_at` to now, then deletes the `context_item` rows and the
item. The blob and its object stay; the orphaned blobs' reclaimer removes them once no item has
named them for its stale age. An ingest in flight runs on, since the blob stays. The client deletes
an item from its item view, through the `item-delete` dialog ([Client](client.md#the-item-view)).

## The blob protocol

A create writes its blob in three steps:

1. In one transaction, it touches the blob row, moving its `updated_at`, or inserts it as
   `pending`. A row already `available` has its object, so the item is created in this
   transaction, which holds the row's lock, and nothing is written to the bucket.
2. Otherwise it writes the object at `sha256/<hex>`.
3. In a second transaction, it marks the row `available` and creates the item.

A create that finds the row pending, its own or one left behind, writes the object again. One
that finds the row gone when it marks it starts over, up to three attempts. So an `available`
row always has its object, and a reclaimer that locks a row to remove its content meets any
create over it: the create either waits on the lock and starts over, or touched the row first,
making it fresh, and the reclaimer passes it by. Ingest's writes keyed by the content touch and
lock the row the same way, through `items.Service.Hold` ([Ingest](ingest.md#submission)).

## Reclamation

go-database's sweeper, a reactor of the composition root
([`internal/app/reactors.go`](../internal/app/reactors.go)), runs three reclaimers, each owned by
the domain whose data it removes, beside the messaging tables' two retentions
([Stack](stack.md#messaging)) and the chat's `sessions` reclaimer ([Chat](chat.md#sessions)).
Each is scheduled by its block under `sweep`: the least time between the starts of two of its
passes (`interval`) and the most units one pass removes (`budget`). The sweeper takes a session
advisory lock per reclaimer, `sweep.<name>`, a prefix [`data/locks.go`](../data/locks.go)
reserves, so two replicas never run one reclaimer at once. The sweeper is a readiness check:
`/readyz` lists `sweeper`.

| Reclaimer | Owner | What it removes | Defaults |
|-----------|-------|-----------------|----------|
| `expired_uploads` | `uploads.Service.Reclaimer` | Uploads past their expiry, earliest first, and their chunks by cascade | `interval` 1m, `budget` 100 |
| `pending_blobs` | `items.Service.PendingReclaimer` | Blob rows left `pending` past `stale_age` that no item names, and their objects | `interval` 5m, `budget` 100, `stale_age` 1h |
| `orphan_blobs` | `items.Service.OrphanReclaimer` | `available` blobs no item names whose `updated_at` is past `stale_age`, their objects, and the content's chunk and ingest records | `interval` 15m, `budget` 100, `stale_age` 24h |

The blob reclaimers follow the blob protocol. Each unit is its own transaction that claims one
row with `FOR UPDATE SKIP LOCKED`, passing over a row a create holds, deletes the object while it
holds the lock (a missing object is success), then deletes the row. A failed object delete rolls
the unit back and ends the pass.

The orphaned blobs' reclaimer also removes what only that content leads to, between the object
and the row: the source occurrences whose input is the blob's SHA-256, with their sources by
cascade; the chunks no remaining source's text names; the embeddings, in every space, that no
remaining chunk's text names; and the content's ingest records under every profile, with their
batch headers and any kept upload.

Each field has an override, `MIKOSHI_SWEEP_<RECLAIMER>_<FIELD>`, such as
`MIKOSHI_SWEEP_ORPHAN_BLOBS_STALE_AGE`, and each value must be positive.

## Events

Each command that changes an item or a reference emits one event, written to the outbox in the
transaction that makes the change ([`domain/items/messaging.go`](../domain/items/messaging.go)),
and published to the `MIKOSHI` stream once that transaction commits. A command that is refused,
fails, or changes nothing emits nothing: a completion that returns an item an earlier or
overlapping completion created, a completion that returns another upload's file item of the same
content and name, placing a reference already in place, and withdrawing one not in place answer as
before and publish no event. Reads, the covered read, and the
reclaimers emit nothing; a reclaimer removing an orphaned blob is not an item command. Ingest's
content events are on the content, not the item ([Ingest](ingest.md#events)).

| Type | Subject | Command | Data |
|------|---------|---------|------|
| `mikoshi.item.created` | The item's id | A file, record, or analysis create | `{"id", "type", "name", "media_type", "sha256", "size", "route", "kind", "duration", "origin"}` |
| `mikoshi.item.deleted` | The item's id | Delete | `{"id"}` |
| `mikoshi.context.item.added` | The context's id | Place a reference, or an analysis create that places the analysis | `{"context_id", "item_id"}` |
| `mikoshi.context.item.removed` | The context's id | Withdraw a reference | `{"context_id", "item_id"}` |

A created item's data is the item as the read presents it, without `created_at` and `ingest`, its
`type` `file`, `record`, or `analysis`. Only an analysis's data has `origin`: `{"context_id",
"target_context_id", "session_id", "turn_seq", "model", "citations", "approval",
"subagent_session_id", "continues"}`. `turn_seq` is absent for an extraction and a bound analysis;
`target_context_id`, `subagent_session_id`, `continues`, and `approval` are present only for a bound
analysis, `continues` only for a resumed sub-agent's answer that follows an earlier one, and
`approval` only when a person approved it. The origin never carries the system prompt, the messages,
the instruction, or the schema. An analysis create that places its analysis emits
`mikoshi.context.item.added` after it, in the same transaction. A file's event is written by the
transaction that creates the item: the first transaction when the blob is already `available`,
otherwise the second, which marks the blob ([The blob protocol](#the-blob-protocol)). A delete emits
one event, on the item; the references it removes with the item emit none. Every event carries the
attributes and extensions [Stack](stack.md#messaging) lists.

## The HTTP API

The routes mount under `/api`. Every refusal is a problem response.

| Method | Path | What it does |
|--------|------|--------------|
| `POST` | `/api/uploads` | Create a resumable upload (draft-16); the completing request answers 201 with the file item, or 200 with the file item of the same content and name |
| `HEAD`, `PATCH`, `DELETE` | `/api/uploads/{id}` | Read an upload's offset, append to it, or cancel it |
| `POST` | `/api/items` | Create a record from a JSON body named by `Content-Disposition`; 201 with the item and its `Location` |
| `GET` | `/api/items` | One page of every item, in creation order; with `sha256`, of the items over that content |
| `GET` | `/api/items/{id}` | The item, an analysis with its `origin` |
| `GET`, `HEAD` | `/api/items/{id}/content` | The item's content as a download, with its SHA-256 as `ETag`; 304 on a matching `If-None-Match` |
| `DELETE` | `/api/items/{id}` | Delete the item and its references; 204 |
| `GET` | `/api/items/{id}/ingest` | What happened to the item's content: its ingest's state and each run's stages ([Ingest](ingest.md#what-happened-to-an-item)) |
| `POST` | `/api/items/{id}/ingest/retry` | Retry the ingest of the item's content when it is `failed`, `cancelled`, or `incomplete`; 202 with the ingest state ([Ingest](ingest.md#retry)) |
| `GET` | `/api/contexts/{id}/items` | One page of the items the context covers, in creation order |
| `GET` | `/api/contexts/{id}/items/{item}` | 204 when the item is placed in the context, 404 when it is not |
| `PUT` | `/api/contexts/{id}/items/{item}` | Place the item in the explicit context; 204 |
| `DELETE` | `/api/contexts/{id}/items/{item}` | Withdraw the item's reference from the explicit context; 204 |

The items and reference routes refuse with:

- 400: a malformed id or `sha256`; a `sort` or `filter` on a read; a cursor the read did not
  issue; a record with no name or a body that is not JSON.
- 404: an unknown item, or a reference's unknown context or item; a reference's read of an item
  not placed in the context.
- 408: a record body slower than the transfer rate.
- 409: a reference to a query context.
- 413: a record body over `uploads.max_append_size`.
- 503: the database is unreachable.
