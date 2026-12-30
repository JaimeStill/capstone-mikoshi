# Stack

Mikoshi runs on one declared stack, with one provider per capability.

- SQL: PostgreSQL 19 with the pgvector and pg_trgm extensions, through
  [go-database](https://github.com/standards-lab/go-database) for the pool and its administration
  and [sqlate](https://github.com/standards-lab/sqlate) for the dialect and the migrator. Locally
  it runs in the image the compose file builds from
  [`compose/postgres/Dockerfile`](../compose/postgres/Dockerfile), with pgvector 1.0.0 compiled
  from source.
- Object storage: an S3 bucket, through [go-storage](https://github.com/standards-lab/go-storage)'s
  `s3` provider. Locally it is SeaweedFS's S3 gateway, in the image the compose file builds from
  [`compose/seaweedfs/Dockerfile`](../compose/seaweedfs/Dockerfile), or the capstone stack's
  gateway through `MIKOSHI_STORAGE_ENDPOINT=http://127.0.0.1:8335`. Mikoshi creates its bucket at
  startup.
- Messaging: NATS with JetStream, through
  [go-messaging](https://github.com/standards-lab/go-messaging)'s runtime, its `nats` provider
  for the broker, and its `postgres` engine for the outbox and inbox tables. Locally it is the
  NATS server the compose file builds from [`compose/nats/Dockerfile`](../compose/nats/Dockerfile),
  on `127.0.0.1:4228`, or the capstone stack's through `MIKOSHI_NATS_URL=nats://127.0.0.1:4226`.
  Mikoshi owns the streams `MIKOSHI` and `MIKOSHI_WORK`, which it creates or updates at startup,
  and reads Bunrei's `BUNREI_JOBS` as a consumer ([Messaging](#messaging)).
- Embeddings: an OpenAI-compatible embedding endpoint, through
  [go-ai](https://github.com/standards-lab/go-ai)'s client, which search embeds a query through.
  The endpoint is optional and joins no readiness check ([Search](search.md#configuration)).
- Models: an OpenAI-compatible endpoint serving the chat's agent model, the model gateway's `agent`
  alias, through go-ai's client, which the chat's agent loop calls. The endpoint is optional and
  joins no readiness check ([Chat](chat.md#configuration)).
- Document processing: Bunrei's API, through its `client` module, which ingest submits content
  through. With no base URL, ingest is off ([Ingest](ingest.md#configuration)). Locally it is the
  development stack's Bunrei ([Bunrei in the development stack](#bunrei-in-the-development-stack)):
  the local overlay sets its API's base URL, `http://127.0.0.1:8082/api`, and its job stream's
  NATS server, the stack's `nats://127.0.0.1:4228`.

## Bunrei in the development stack

`mise run stack:up` starts Bunrei once PostgreSQL, SeaweedFS, and NATS are healthy, and waits
until Bunrei's `/readyz` answers 200. It runs capstone-bunrei's published image,
`ghcr.io/jaimestill/capstone-bunrei`, at the tag the `FROM` of
[`compose/bunrei/Dockerfile`](../compose/bunrei/Dockerfile) pins, which `mise run currency`
reports and `mise run upgrade` raises; nothing is compiled. It listens on `127.0.0.1:8082`, which
`BUNREI_PORT` moves; the local overlay names that port, so a moved port needs
`MIKOSHI_BUNREI_BASE_URL` too.

Bunrei runs on the stack's own servers:

- NATS, where it owns its job stream, `BUNREI_JOBS`, and its work queue, `BUNREI_WORK`.
- SeaweedFS, under the published development credentials, in the bucket `bunrei`, which Bunrei
  creates at startup.
- PostgreSQL, in the database `bunrei` as the role `bunrei`, password `bunrei`, not a superuser.
  The development PostgreSQL creates both from
  [`compose/postgres/bunrei.sql`](../compose/postgres/bunrei.sql), which its compose file mounts,
  when it starts on an empty data volume; Mikoshi's own database stays `app`. The integration
  and image tiers' PostgreSQL create neither, and those tiers never start Bunrei.

Its work directory lives in its own named volume, `mikoshi-bunrei-work`, which `stack:down` keeps
and `stack:reset` drops.

`stack:up` is the one task granted `BUNREI_GATEWAY_TOKEN`, which the stack gives Bunrei as its
`AI_GATEWAY_TOKEN` for its model calls through the model gateway ([Secrets](secrets.md)). Without
a key that decrypts it, Bunrei fails its startup and `stack:up` fails, printing the stack's logs.

A development stack whose PostgreSQL volume predates Bunrei has no `bunrei` role or database,
since the init script runs only on an empty volume. Run `mise run stack:reset` once, then
`mise run stack:up`; the reset drops the stack's data.

## Staging the demo dataset

The demo dataset is capstone-data-intelligence's, and its tooling stages it.
`mise run dataset -- <group> <verb> [args...]` runs that repository's dataset command of the
same name in its checkout, under the checkout's own tools; with no arguments it lists the
commands. The checkout is `../capstone-data-intelligence`, beside this repository, unless
`CAPSTONE_ROOT` names another; with none there, the task fails naming the path it looked for.
The command runs in the checkout, so a relative path among its arguments resolves against the
checkout, not against this repository.

Each command talks to the Mikoshi at `MIKOSHI_URL`, `http://127.0.0.1:8080` unless set, the
address `mise run serve` listens on, whatever the checkout's own default is. Against
`mise run stack:up` and `mise run serve`:

- `mise run dataset -- source fetch` fills the checkout's file cache, `dataset/.cache/`, which the
  load uploads from.
- `mise run dataset -- tree load` adds the definition's contexts, files, and records that Mikoshi
  lacks, and each one's place in its contexts, so a second load adds nothing.
- `mise run dataset -- tree reset` deletes every item that matches a file or a record of the
  definition by type, name, and SHA-256, wherever it is placed, then the definition's three top-level
  contexts, `tour`, `share`, and `views`, with their subtrees.

Each takes another definition's path as its last argument. The web client's live tier has one of its
own, whose load and reset leave the demo dataset as it is
([`web/README.md`](../web/README.md#the-live-tier)).

`mise run dataset:live` runs the checkout's `dataset:live` against the same Mikoshi, with the same
`CAPSTONE_ROOT` and `MIKOSHI_URL`: a tree load, a second load that creates nothing, a reset, and a
last load, asserting each step's counts, which leaves the dataset loaded. It then waits for every
item's ingest to complete, so it needs ingest on. Its reset deletes the definition's items and
whatever contexts sit under `tour`, `share`, and `views`; any other item placed there loses that
place but stays ([Contexts](contexts.md)). `mise run check` never runs it.

## The `sdk/` boundary

`sdk/` holds code shaped to graduate into a library. Its one package,
[`sdk/agent`](../sdk/agent/doc.go), holds the agent loop, its tool contract, and its session
store interface, shaped to become go-ai's agent loop ([Chat](chat.md#the-agent-loop)). A package
under `sdk/` imports go-ai and the standard library alone, and no Mikoshi package outside `sdk/`:
it takes whatever it needs from Mikoshi as a parameter or through an interface it declares, as
the loop takes its session store. `mise run check` refuses any other import through
golangci-lint's depguard ([`.golangci.yml`](../.golangci.yml)). Outside `sdk/`, only the domain
packages that use it and the integration tier import from it, a convention review holds. The
chat domain is one: it implements the store and fills the tool contract.

## Standard and native tiers

Each use of a capability runs at one of two tiers. The standard tier uses the technology's
common standard, ISO/IEC 9075 SQL for the database. The native tier uses the provider's own
features. Everything pgvector adds (the `vector` type, the `hnsw` index method, the
`vector_cosine_ops` operator class, and the distance operators) is native tier.

Only these packages import a provider or use pgvector:

- The composition root, `internal/app`. `infrastructure.go` opens the pool through go-database's
  `postgres` provider, its `sql` node wraps the pool in sqlate's `postgres` dialect, its
  `storage` node wraps go-storage's `s3` client in a `storage.Store`, and its `broker` node is
  go-messaging's `nats` broker. Its `embedding` node is go-ai's client of the `embedding` block's
  endpoint, nil when no `base_url` is set, and `domain.go`'s `embedder` node adapts it to the
  search domain's `Embedder`; its `agent` node is go-ai's client of the `agent` block's endpoint,
  nil the same way, which `domain.go` hands the chat domain. Its `bunrei jobs` node is
  go-messaging's `nats` broker bound to Bunrei's job stream, a `JobStream` that is both the
  `Journal` ingest follows and the `History` the event relay reads, and its `ingest queue` node
  is the `nats` work queue of ingest's follows, each nil when ingest is off. Its `inbox` node is
  go-messaging's inbox over the `postgres` engine's statements. `admin.go` declares pgvector to
  the migrator by name, from sqlate's `postgres/pgvector`, and declares go-messaging's `postgres`
  migration set beneath Mikoshi's own. `reactors.go` builds the messaging runtime over the broker
  and go-messaging's `postgres` statements, the sweeper's two retentions from that engine, and a
  second runtime over the broker that runs ingest's followers.
- The migrations, `data/migrations`, which create the `vector` column and space 1's HNSW index.
- The admin domain, `admin/database`, through go-database's admin service alone: it reports
  pgvector's status in the schema status and imports no provider.
- The search domain's native statement files, which read through pgvector's HNSW index and set
  its scan settings; the package itself imports no provider and receives the query's embedder
  as its own `Embedder` interface.
- The ingest domain's [`write_embeddings.sql`](../domain/ingest/statements/write_embeddings.sql),
  which casts each vector's text to pgvector's `vector`; the package imports no provider.

Every other package stays provider-free. The admin service receives the pool as a go-database
`database.DB`. The domains receive the `sql` node's `data.Database`, the dialect-wrapped session
and the pattern catalog their statements compile against. The items domain, the one package that
keeps objects, receives the `storage` node's `storage.Store`, go-storage's standard tier. The
integration harness and suite sit outside the service's process and reach the database and the
gateway directly: the harness makes each test's database through sqlate's `postgres/pgtest` and
reaches a bucket through go-storage's `s3`, and the suite names pgvector from `postgres/pgvector`
and runs pgvector queries to prove the index. The package boundary is a convention held in
review.

sqlint holds each statement file to its tier. `mise run check` runs it under
[`sqlint.toml`](../sqlint.toml), which fails a statement file in `domain/*/statements` or
`data/statements` that is headed `tier: standard` and uses a native form PostgreSQL or pgvector
declares. Thirteen statement files are native tier, each headed `tier: native` with the form it
uses and its ports:

- [`data/statements/lock.sql`](../data/statements/lock.sql), the context tree's advisory lock,
  `pg_advisory_xact_lock` over `hashtext`.
- [`domain/items/statements/claim_stale_blob.sql`](../domain/items/statements/claim_stale_blob.sql)
  and [`claim_orphan_blob.sql`](../domain/items/statements/claim_orphan_blob.sql), the blob
  reclaimers' claims, `SELECT ... FOR UPDATE SKIP LOCKED` ([Items](items.md#reclamation)).
- [`domain/search/statements/lexical.sql`](../domain/search/statements/lexical.sql),
  [`scan_settings.sql`](../domain/search/statements/scan_settings.sql), and
  [`nearest_space_1.sql`](../domain/search/statements/nearest_space_1.sql), search's full-text
  ranking, its HNSW scan settings, and space 1's nearest-neighbour read
  ([Search](search.md#the-native-statements)).
- [`domain/chat/statements/call_turn.sql`](../domain/chat/statements/call_turn.sql), the turn
  holding a sub-agent's call, by `jsonb` containment (`@>`).
- [`domain/ingest/statements/write_occurrences.sql`](../domain/ingest/statements/write_occurrences.sql),
  [`write_sources.sql`](../domain/ingest/statements/write_sources.sql),
  [`write_chunks.sql`](../domain/ingest/statements/write_chunks.sql), and
  [`register_chunker.sql`](../domain/ingest/statements/register_chunker.sql), ingest's writes that
  keep an existing row, `INSERT ... ON CONFLICT DO NOTHING`; and
  [`write_embeddings.sql`](../domain/ingest/statements/write_embeddings.sql) and
  [`keep_upload.sql`](../domain/ingest/statements/keep_upload.sql), its writes that update one,
  `INSERT ... ON CONFLICT DO UPDATE`, the first also casting text to pgvector's `vector`
  ([Ingest](ingest.md#committing-a-batch)).

sqlint does not check the migrations' forms, so review holds the migrations list below.

## Messaging

The broker owns the stream `MIKOSHI`: its `Start` creates the stream or updates it to the `nats`
block, capturing the subjects `mikoshi.>` and keeping each event for `max_age`, 168h. Every event
type Mikoshi emits starts with `mikoshi.`, and each event is published with its type as its NATS
subject. A domain emits through the runtime's recorder in its command's transaction, so the
outbox row commits exactly when the change it reports does, and the outbox relay publishes each
committed outbox row to the broker. The outbox relay holds the quiesce gate shared for each row,
so it pauses while an admin verb holds the gate. `/readyz` lists `broker` and `relay`.

Mikoshi survives the recreation of `MIKOSHI`. When an operator's reset deletes the stream and
creates it again under a running Mikoshi, each durable consumer on it (the ingest submitter's
`ingest` and `ingest-retry`) binds again to the new stream with the same configuration and
receives from its first event. The outbox relay publishes to the new stream, and `/readyz` stays
ready. A consumer deleted on an unchanged stream, or a stream deleted and not created again within
two seconds, still fails its reactor and stops the service. A reset of `MIKOSHI` leaves
`MIKOSHI_WORK` alone.

Every event carries `source` `mikoshi`. The recorder stamps the `layer` extension `mikoshi` on
every event, and each raise sets the `correlationid` extension through the
[`correlation`](../correlation/doc.go) package: the request's id, which its response carries as
`X-Request-Id`, or a fresh UUIDv7 when the command runs outside a request. An event another
service's event caused, ingest's content events, takes its `correlationid` from that event and
carries its id as `causationid`, through `correlation.CausedBy` ([Ingest](ingest.md#events)).

The domains use go-messaging's base module alone, through the recorder the composition root
hands them; `correlation` uses go-core's `event` package. Only the composition root imports
the `nats` provider or the `postgres` engine, and the integration harness binds the stream as a
consumer, never its owner, through the `nats` provider.

Ingest uses two more streams ([Ingest](ingest.md#following-a-job)). Mikoshi owns `MIKOSHI_WORK`,
the follow queue, a go-messaging work queue whose subjects, `mikoshi-work.ingest` for follows and
`mikoshi-work.dead` for dead letters, lie outside the `mikoshi.>` that `MIKOSHI` captures. It reads
Bunrei's `BUNREI_JOBS` as a consumer, never its owner, each job on its subject
`bunrei.job.<job>`, and the event relay reads the whole stream through the same broker
([Events](events.md#mikoshis-jobs)). Each follow claims the job events it handles in the inbox
under the consumer `ingest-follow`. The follows run on a second runtime that holds no quiesce
gate, since a follow lasts as long as its job; each job event's transaction holds the gate shared
instead. The integration harness owns a `BUNREI_JOBS` stream of its own, which its fake Bunrei
appends to.

The sweeper also runs the messaging tables' retentions, each scheduled by its block under
`sweep`:

| Reclaimer | What it removes | Defaults |
|-----------|-----------------|----------|
| `outbox_messages` | Outbox rows published more than `age` ago | `interval` 5m, `budget` 500, `age` 168h |
| `inbox_messages` | Inbox rows handled more than `age` ago | `interval` 5m, `budget` 500, `age` 168h |

Each field has an override, `MIKOSHI_SWEEP_<RECLAIMER>_<FIELD>`, such as
`MIKOSHI_SWEEP_OUTBOX_MESSAGES_AGE`. The `messaging` and `nats` blocks take the
`MIKOSHI_MESSAGING_*` and `MIKOSHI_NATS_*` overrides.

## What a provider swap changes

SQL is schema-bound: moving to another SQL engine is a port, because Mikoshi owns a schema
written for PostgreSQL. A port changes the provider imports in `internal/app` and the
migrations below, and leaves the configuration's shape and the other packages as they are.

- `0001_embedding_space`: `jsonb` for a space's settings.
- `0002_embedding`: pgvector's untyped `vector` column, and the `~` regular-expression `CHECK`
  on the SHA-256 key. Another engine stores the vector as an array or in a separate vector
  store.
- `0003_space_a`: the partial `hnsw` index with `vector_cosine_ops` over the cast to
  `vector(1024)`. Another engine expresses a per-space nearest-neighbour index differently or
  not at all.
- `0004_chunker`: `jsonb` for a chunker's settings.
- `0005_source_occurrence`, `0006_source`: the `~` `CHECK`s on the SHA-256 columns.
- `0007_chunk`: the `~` `CHECK`s, and the stored generated `to_tsvector('simple', text)` column
  with its GIN index. Another engine uses its own full-text index.
- `0008_context`: `jsonb` for a query context's filter, checked with `jsonb_typeof` and
  `jsonb_array_length`, and `timestamptz` with its `now()` default for the creation time.
- `0009_upload`: the `~` `CHECK` on the upload's SHA-256, `bytea` for its hash state, and
  `timestamptz` for its expiry.
- `0010_upload_chunk`: `bytea` for a chunk's content.
- `0011_blob`: the `~` `CHECK` on the blob's SHA-256, and `timestamptz` with its `now()` default
  for the creation and update times.
- `0012_item`: the `~` `CHECK` on the item's SHA-256, and `timestamptz` with its `now()` default
  for the creation time.
- `0013_context_item`: `timestamptz` with its `now()` default for the creation time.
- `0014_active_space`: the unique partial index that holds at most one space active. Another
  engine uses a filtered unique index or a single-row pointer table.
- `0015_chat_session`: `timestamptz` with its `now()` default for the creation and activity
  times, and for the lease's expiry.
- `0016_chat_turn`: `jsonb` for a turn's items, checked with `jsonb_typeof`, and `timestamptz`
  with its `now()` default for the commit time.
- `0017_chat_queued_message`: `timestamptz` with its `now()` default for the queuing time.
- `0019_analysis`: `jsonb` for an analysis's messages, schema, and citations, the messages and
  citations checked with `jsonb_typeof`.
- `0031_ingest`, `0033_ingest_batch`: the `~` `CHECK`s on the SHA-256 and digest columns, and
  `timestamptz` with its `now()` default.
- `0035_ingest_upload`: `timestamptz` with its `now()` default for the creation time.

A port also changes the native statement files:

- `data/statements/lock.sql`: the advisory lock. Its header names the replacements:
  `sp_getapplock` (SQL Server), `GET_LOCK` (MySQL), `DBMS_LOCK` (Oracle), or a `FOR UPDATE`
  mutex row.
- `domain/items/statements/claim_stale_blob.sql` and `claim_orphan_blob.sql`: the claim that
  locks a row and skips one another transaction holds. Their headers name the replacements:
  `UPDLOCK` with `READPAST` (SQL Server), or `FOR UPDATE SKIP LOCKED` (MySQL 8).
- `domain/search/statements/lexical.sql`, `scan_settings.sql`, and each `nearest_space_<id>.sql`:
  the full-text ranking, the HNSW scan settings, and the per-space nearest-neighbour reads. Their
  headers name the replacements ([Search](search.md#the-native-statements)).
- `domain/chat/statements/call_turn.sql`: the `jsonb` containment test. Its header names the
  replacements: `OPENJSON` (SQL Server) or `JSON_CONTAINS` (MySQL).
- ingest's six native statements: the insert that keeps or updates an existing row. Their headers
  name the replacements: `MERGE` with `HOLDLOCK` (SQL Server), or `INSERT IGNORE` and
  `INSERT ... ON DUPLICATE KEY UPDATE` (MySQL 8).
