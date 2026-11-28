# goal · capstone.data-intelligence.mikoshi

- **State:** idle
- **Task:** none
- **Branch:** none

## Tasks

1. [x] web-shell
2. [x] store
3. [x] contexts
4. [x] upload
5. [x] browser-upload
6. [x] items
7. [x] event-extensions
8. [x] context-events
9. [x] sse-codec
10. [x] sse-writer
11. [x] go-ai-sse
12. [x] hybrid-search
13. [ ] context-tools
14. [ ] pgvector-types
15. [ ] ingest
16. [ ] space-switch
17. [ ] standing-analyses
18. [ ] lineage
19. [ ] sse-event-sequence
20. [ ] event-relay
21. [ ] client-design
22. [ ] items-client
23. [ ] chat-client
24. [ ] admin-overlay
25. [ ] signal-flow
26. [ ] image
27. [ ] foundation-notes

## Task brief · hybrid-search

**Problem**

Mikoshi stores chunks with a `simple` tsvector and embeddings in registered spaces, but nothing
searches them. context-tools' search tool and chat-client's search view need a ranked search that
stays inside the selected context: a lexical and a nearest-neighbour ranking fused by reciprocal
rank fusion, with no reranker, narrowed by item and source-kind facets, embedding the query in the
active space through Torii's embedding alias, shaped to graduate into `retrieval`. Calling Torii
needs Mikoshi's own interactive key, so Mikoshi gains a secrets file and a key. Neither
PostgreSQL, pgvector, sqlate, nor the standard library offers fusion, so Mikoshi builds the small
part itself.

**Behaviors**

1. **Active marker.** An embedding space has an `active` marker; the database refuses a second
   active space. The migration marks space 1 active. Search reads the active space's ID,
   dimensions, metric, and query prefix through the marker.
2. **`search` configuration block**, each field env-overridable: RRF constant 60, 100 candidates
   per ranking, `ef_search` 100, iterative scan `relaxed_order`, hits 20 by default and 100 at
   most. Startup refuses, naming the field: a non-positive value, a default above the maximum, a
   maximum above the candidate depth, an `ef_search` below the candidate depth or above pgvector's
   limit, an iterative scan other than `off`, `strict_order`, or `relaxed_order`. Nothing edits it
   at runtime.
3. **`embedding` configuration block**: `base_url`, `model`, `token`, timeout. The token is a
   secret the granted mise tasks fill from `AI_GATEWAY_TOKEN` when unset. A malformed URL or
   non-positive timeout fails startup. With no `base_url`, search runs lexical-only (behavior 10).
   The endpoint joins no readiness check.
4. **Statements checked at startup**: every search statement against the migrated schema; startup
   fails when a registered space has no nearest-neighbour statement of its own.
5. **Scope.** A search covers exactly the items the context covers (the covered-items read's set),
   reaching their chunks through their content's source occurrences and sources, and never returns
   a chunk only out-of-scope items lead to.
6. **Item facets**: `type`, `kind`, `route`, `duration`, `created_at`, under the context filters'
   operators. The query-context filter contract stays `route`, `kind`, `duration`.
7. **Source facet**: the chunk's source kind (output, metadata, vision, transcript).
8. **Lexical ranking**: in-scope chunk texts by `websearch_to_tsquery` under `simple`, ranked by
   `ts_rank_cd`, reading the configured candidates.
9. **Semantic ranking**: the active space's query prefix plus the query text, embedded through
   go-ai; a vector whose length isn't the space's dimensions is refused. It reads the active
   space's nearest in-scope embeddings by the space's metric through that space's index, with the
   configured `ef_search` and iterative scan scoped to the search's read-only transaction, then
   re-sorts the candidates by exact distance. A chunk whose embedding holds an error ranks
   lexically only.
10. **Lexical-only answers**: with no endpoint configured, the endpoint unreachable, an error
    answer, a wrong dimension, or no active space, the search answers from the lexical ranking
    alone, says the semantic ranking is missing and why, and logs it. A failed lexical ranking
    answers 503.
11. **Fusion**: hits are distinct chunk texts keyed by SHA-256, each scoring the sum of
    1/(k + rank) over the rankings that hold it, ties broken by the SHA-256. A hit carries its
    text, fused score, its rank in each ranking (null when absent), and each in-scope occurrence:
    item ID, source kind, chunk key, span. The top `size` hits return.
12. **HTTP read**: `GET /api/contexts/{id}/search` takes `q` (required), `size`, and facets as
    `field[op]=value`; 200 with the hits and the semantic ranking's status. It refuses a page,
    cursor, or `sort`. 400 for an empty `q`, unknown facet or operator, wrongly typed value, or
    `size` out of range; 404 for an unknown context; 503 when the database is unreachable.
13. **One service**: the domain service's search method behaves as the route does, for
    context-tools in-process; the fusion and hit types import no other Mikoshi domain.
14. **Index proof**: over ≥2,000 fixture embeddings in space 1, an in-context search's
    nearest-neighbour statement scans the space's index (EXPLAIN), returns in-scope chunks only,
    and a facet narrows it.
15. **Secrets**: Mikoshi commits a secrets file holding `AI_GATEWAY_TOKEN` (its interactive Torii
    key, described with its issuing page); the check refuses an undescribed secret, a plaintext
    value, a tracked age key, and an unignored local override. Torii's key list names consumer
    `mikoshi`, class `interactive`. Once gb10-2 renders, a gated live test embeds a query through
    Torii and checks 1,024 dimensions and that the served model is the active space's; it skips
    with no Torii base URL.
16. **Documentation**: the docs describe search, its configuration, its native statements and
    ports, and that a root-context search covers only items referenced in the tree; the capability
    map marks hybrid search built.

**Test seams**
- The domain service's search method, and the pure fusion function.
- `GET /api/contexts/{id}/search` in the integration tier against go-ai's `aitest` endpoint.
- Configuration's finalize for the `search` and `embedding` blocks.
- `mise run check`, `mise run integration`, `mise run currency` in both repositories.

**Slices**
1. **Upgrade ai-hosting**: mteb 2.27.27, loki 3.7.11; currency reports only the Python hold; check
   passes.
2. **Upgrade capstone-mikoshi**: go-core v0.14.0, go-web-sdk v0.20.0; currency reports nothing;
   check passes.
3. **Active space and configuration** (behaviors 1–3).
4. **Rankings and fusion**: resolver, lexical and nearest-neighbour statements, facets, fusion, a
   service search over a given vector, the index proof (4–9, 11, 13, 14).
5. **Query embedding**: go-ai v0.6.0, the client node, prefix, dimension check, lexical-only
   answer, tested against `aitest` (9, 10).
6. **HTTP read and docs** (12, 16).
7. **Secrets and the key**: fnox file, mise wiring, secrets lint; `hosting key issue mikoshi
   interactive`, ai-hosting's key list on its `hybrid-search` branch; once the architect renders
   on gb10-2, the live test (15).

**Out of scope**
- Space status, re-embedding, rollback, the activation command, per-type spaces (space-switch,
  pgvector-types).
- Reranking, per-language text-search configurations, CJK lexical search (`retrieval`).
- Typed item metadata; choosing among chunkers; moving the covered set into SQL.
- The client's search view (chat-client); unifying the secrets lint (`shared-secrets-lint`).
- Any change to go-ai, sqlate, or Torii's routes.

**Door**

Two-way. The branches revert and the migration has its down. The key issue and the gb10-2 render
reach outside the repositories (Torii admits a new consumer; the key's ciphertext enters Mikoshi's
public history once pushed) but stay reversible: `hosting key revoke mikoshi` and a render
withdraw the key, and the ciphertext decrypts only on the recipients' devices.

## Decisions

- capstone: contracts (`chunks`, `protocol`, `events`) are designed in `.foundation` at capstone-data-intelligence; Bunrei and Mikoshi build against them, and a task that reads one opens its summary with "Waits on".
- capstone: Bunrei's `client` module is released by tag (`client/v0.1.0` at `api`); Mikoshi imports the published version, never a replace directive.
- capstone: the SSE tasks are Mikoshi's (moved from `.bunrei`, which keeps docproc, docinfer, and go-messaging).
- signal boundary: a model's token stream travels as direct SSE inside the one request that asked for it; only committed outcomes become go-messaging events (one per committed turn or analysis, with lineage); live views read events, never streams. Rejected: token deltas on go-messaging (a JetStream ack per publish, an outbox row and transaction, retention, lost cancellation).
- SSE layering: the codec is go-core's `sse` package, and the HTTP writer is go-web-sdk's `EventStream`. Rejected: a Mikoshi-local relay package, tmaxmax/go-sse, r3labs/sse.
- context-tools: SSE holds under replicas (request-scoped, no sticky sessions); settle ingress buffering and idle timeout, HTTP/2, any end-of-stream event (go-web-sdk's writer sends none), and the drain policy for in-flight answers there.
- evidence 15: the browser's transport is Mikoshi's SSE relay (`event-relay`), which also serves
  the job subjects of the jobs Mikoshi submitted from Bunrei's job stream, so the live views see
  Bunrei's stages through Mikoshi; `ingest` re-raises none of them. Rejected: re-raising each
  stage event into Mikoshi's stream (an outbox row per `inference`).
- client routes (contexts, items): address by id, or keep the last segment free of dots; go-web-sdk's `NewClient` answers a last segment with an extension as an asset (a 404 problem), never the shell.
- store: each embedding space is registered by its own migration, so adding a space means a Mikoshi release. Rejected: runtime registration issuing DDL outside the migration history.
- store: `ingest` registers chunkers at runtime by inserting into the `chunker` table, whose surrogate ID keys each chunk.
- store: currency is sqlate's shared script, verbatim.
- store: `ingest` maps docproc's empty parent and where to NULL (the columns refuse `''`), and writes a source's stage name, version, and configuration hash all or none.
- store: the schema check caches its readiness for a few seconds, so `/readyz` trails an out-of-band schema change by that long.
- context-tools: consider a context-bound sub-agent for one-off wider analyses: a tool starts a sub-agent bound to a given context (the root included), whose cited answer is recorded with that boundary in its provenance; settle its approval, budgets, and process model there. Input for `spike-go-harness`.
- browser-upload: web-app-sdk's own `./upload.js` is the draft-16 browser client, and
  `Client.upload` stays the one-request upload. Rejected: tus-js-client (it stops at draft-05 and
  sends no digests), and a method on `Client`.
- browser-upload: the app keeps an upload's Location and resumes it after a reload with
  `open(location, file)`; the handler's Repr-Digest check catches a different file.
- browser-upload: web-app-sdk pins Go and a test-only Go module requiring go-web-sdk's upload
  release, whose handler is the client's interop peer. A draft revision moves go-web-sdk's
  `DraftRevision`, web-app-sdk's `DRAFT_REVISION`, and the module's requirement together.
  Rejected: a test server command in go-web-sdk, and tusd as the peer (v2.10.4 speaks interop
  versions 3–6 only).
- browser-upload: `create` also repeats a creation answered 429 or 5xx, as go-web-sdk's `Client.Create` does (no behavior asked it; flagged at the session brief).
- items: `context-tools` adds the `analysis` item type by a migration that widens `item`'s
  `cc_item_type` check.
- items: `ingest` fills an item's `duration` from docproc's media metadata, and ingests a
  record's `application/json` blob as it does a file's; a record keeps no link to the files it
  annotates.
- items: the covered read collects each query context's matches in Go on every request, paging
  the item projection 500 at a time, because sqlate ANDs filters only; its cost grows with the
  matches, and search's scope reads the same set. `retrieval` may revisit it.
- items: a blob reclaimer claims the row `FOR UPDATE SKIP LOCKED` and deletes the object while it
  holds the lock, so no item names a missing object (behavior 14); `ingest`'s writes for a digest
  respect that row's lock and `updated_at` as a create does (docs/items.md, "The blob protocol").
- items: `ingest` writes `source_occurrence` rows keyed by `input_sha256`, which the orphan
  reclaimer deletes by the blob's digest, with their sources and the chunks and embeddings only
  they lead to.
- client: the web client's feature work holds until the services are mostly complete, so little
  shifts beneath it. `client-design` (after `event-relay`) builds the layout skeleton, with the
  context-tree browser as the side pane whose selection every view reads; `items-client`,
  `chat-client`, `admin-overlay` (an overlay in `sl-settings`' Settings pattern), and
  `signal-flow` follow. New elements live in `web/src/components`, shaped to graduate.
  Rejected: `items-client` right after `items`; admin views as a backlog goal.
- context-tools: each committed turn's event carries the model call's timing (`took_ms`) and
  `usage`, which the signal-flow view's go-ai and Torii rows read.
- event-extensions: go-core names no extension and derives none; `ingest` sets `causationid` from the batch in Mikoshi's own code, as the `correlation` package sets `correlationid`. Rejected: correlation constants and a causing-event helper in go-core.
- event-extensions: go-core's envelope stays standard-library-only. Rejected: CloudEvents sdk-go v2.16.2 (no correlation helper; would replace the envelope every consumer reads).
- context-events: an item's creation is `mikoshi.item.created` whatever its type; `context-tools`' analyses emit it and add no type.
- context-events: `standing-analyses` resolves a deleted item's contexts itself, since `mikoshi.item.deleted` carries only `{"id"}` and the references it withdraws emit none.
- sse-writer: a handler on `EventStream.Serve` must return once its context ends, or the drain outlasts `ShutdownTimeout` and `Service.Run` exits 1. Rejected: a run context the caller passes to `Serve`.
- sse-writer: `Last-Event-ID` is left for the handler to read. `event-relay` and `sse-event-sequence` settle how the relay's cursor travels.
- sse-writer: `middleware/rate-limit`'s go-core `v0.14.0` and go-web-sdk `v0.19.0` bumps stay Unreleased, and no rate-limit tag ships with `v0.20.0`.
- go-ai-sse: a sub-module that must require its base's new tag moves at a checkpoint in the same
  session, after SHIP tags the base, on `<slug>-infer`. Rejected: a separate task.
- hybrid-search: RRF in Go over a lexical and a nearest-neighbour ranking, keyed by chunk text
  SHA-256, in one read-only transaction. Rejected: SQL-side fusion, ParadeDB `pg_search`,
  VectorChord-bm25 (each a new native-tier extension).
- hybrid-search: the `search` block's tuning is startup configuration, never admin-edited.
- hybrid-search: space-switch's activation command sets `embedding_space.active`. Rejected: the
  active space as configuration.
- hybrid-search: the service maps each `nearest_space_<id>` statement to its space by file name,
  and startup fails without one, so a new space's migration ships with its statement.
- hybrid-search: the service always embeds the query, with the space row's `query_prefix` and
  go-ai's `InputNone`; a caller passes no vector. Rejected: a go-ai `EmbeddingProfile` in
  configuration.
- hybrid-search: a semantic ranking that can't run leaves a lexical-only answer with reason
  `no_endpoint`, `no_active_space`, `endpoint_unreachable`, `endpoint_error`, or
  `dimension_mismatch`; the embedding endpoint joins no readiness check.
- hybrid-search: any failure in the search's transaction, not only the lexical ranking, answers
  503 through `ErrRankingFailed`.
- hybrid-search: the scan settings use `set_config(..., true)` in place of `SET LOCAL`, which
  takes no parameters.
- hybrid-search: a hit is a distinct chunk text with its in-scope occurrences (item, source kind,
  chunk key, span); context-tools' citations and lineage read them.
- hybrid-search: context-tools' search tool calls `search.Service.Search`, as the route does.
- hybrid-search: the integration package imports no `internal/*`, so its embedder cases run
  through the service process, and the live test runs only when `MIKOSHI_INTEGRATION_EMBEDDING`
  names an endpoint.
- hybrid-search: `embedding.model` is the name the endpoint serves the model under: a Torii alias's name (`embedding`, set in `config.local.json`), whose `/v1/models` entry carries the served model as `root`; the model's own name for a direct endpoint.

## Pending edits

- coordinator · context/web-client.md (the backlog entry's summary is at its budget): add webappgen findings from web-shell's inject: when the base is `/`, `mountClient` emits both the `/` not-found branch and the `Mount` branch and a dead `strings` import; inject doesn't add `client.go` to the composition root's `doc.go` layer list; the `# Written by webappgen` header its integration test requires conflicts with comments.md; the browser tier's `ENTRY` and `RENDER_BLOCKING` constants aren't tied to the Go package's `Entry` and `RenderBlocking`; the service's check builds the client twice, and ci.yml's check job builds it again; the root `currency` doesn't run the client's (`mise -C web run currency`), so the client's pins fall behind unreported. Add a go-web-sdk-template finding too: the template ships the older 84-line `scripts/currency.sh`, without the Dockerfile scans or HOLDS; sqlate's and go-database's shared script is current; go-web-sdk also runs the older 80-line script.
- coordinator · retro topic: settle how a document references another repository's document. lint-references can't resolve `context/chunks.md` in capstone-data-intelligence, so Mikoshi's migration headers link it by GitHub URL.
- coordinator · retro topic: go-database's admin service checks statements in `Verify` only through a `Seeder`, so `POST /admin/database/schema/verify` checks no statements unless the service's seeder does. Mikoshi's `data.Seeder` checks none; Mikoshi checks its statements at startup instead (`data.Database.Verify`, docs/admin.md).
- architecture · standards/go-elemental/principles/construction-and-execution.md: state the exception for an interface that must stay standard-library-only (go-web-sdk's `upload.Store.Create` takes six positional inputs after ctx, since a struct would make implementers import go-web-sdk).
- architecture · principles/rolling-currency.md: add a specification revision a library implements (pinned in its source, read from its registry such as datatracker) to the versions the principle covers.
- architecture · `principles/rolling-currency.md`: when adding the specification-revision pin
  already pending, name both go-web-sdk's `DraftRevision` and web-app-sdk's `DRAFT_REVISION`.
- coordinator · `context/web-client.md`: record that web-app-sdk now pins Go for its browser tier,
  the stack's first JavaScript library to do so, for a Go peer used only in tests.
- capstone-data-intelligence · context/events.md, on `event-relay`'s branch: "The browser's
  transport" says the relay also serves Bunrei's job subjects for Mikoshi's jobs.
- coordinator · docs/data-intelligence.md, "The presentation": `.showcase` `acceptance` owns the
  scripted recovery; and Bunrei's pending prompt-tuning backlog edit is covered by `.mikoshi`
  `admin-overlay`, so Bunrei's sync drops it.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml, `sse-codec`: the summary's last sentence reads "Released as go-core v0.14.0." in place of "which carries its unreleased main" (v0.13.0 shipped that main).
- coordinator · roadmap/capstone.data-intelligence.bunrei.toml, `event-stream`: its wait on `event-extensions` holds only if Bunrei raises through an outbox; it appends via `messaging.Journal`, which sets extensions today.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml, `context-events`: repos gain `go-messaging`; the summary reads go-messaging v0.6.0 (nats/v0.6.0, postgres/v0.5.0) with `Setup.Recorder` in place of v0.4.0.
- coordinator · same file, `event-relay`: drop "a database reset" from what recreates the stream; a reset arrives as `mikoshi.database.reset` on a kept stream, and only the root's `stack:reset` recreates it.
- coordinator · backlog: a Mikoshi reset leaves the bucket's objects with no blob rows, which the orphan reclaimer never finds; a candidate fix is an `OnReset` step that clears the bucket.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: goal `repos` gain `ai-hosting`.
- coordinator · same file, `hybrid-search`: "metadata" reads "source kind"; the summary adds the
  active marker.
- coordinator · same file, `space-switch`: drop "the active marker"; it keeps status, re-embed,
  rollback, and the activation command.
- coordinator · same file, `ingest` or `space-switch`: a re-chunk leaves the old chunker's chunks,
  so search returns both chunkings; settle which chunker search reads.
- coordinator · roadmap/retrieval.toml: record k 60, 100 candidates, `ef_search` 100, and the
  `relaxed_order` scan re-sorted by exact distance, for the library to carry.
- coordinator · roadmap/shared-secrets-lint.toml: `repos` gain `capstone-mikoshi` (fourth copy).
- coordinator · retro topic: sqlate's postgres native forms don't flag full-text search (`@@`,
  `ts_rank_cd`, `*_tsquery`, `to_tsvector`).
- coordinator · retro topic: sqlate doesn't classify PostgreSQL's shutdown errors (57P01
  terminating connection, 57P03 shutting down, an unexpected EOF on connect) as
  `ErrConnectionFailed`, so during a database shutdown Mikoshi's reads briefly answer 500 instead
  of 503: items' covered read under search, and likely items' and contexts' routes.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml, `space-switch` or `ingest`: at
  the default depth of 100 candidates, the planner reads a space below a few thousand rows by
  sequential scan and sort rather than its HNSW index; the index proof runs at depth 10.
