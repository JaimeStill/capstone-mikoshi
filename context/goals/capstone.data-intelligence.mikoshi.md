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
13. [x] context-chat
14. [x] analyses
15. [ ] bound-analyses
16. [ ] context-history
17. [ ] agent-prompt
18. [ ] pgvector-types
19. [ ] ingest
20. [ ] space-switch
21. [ ] standing-analyses
22. [ ] lineage
23. [ ] sse-event-sequence
24. [ ] event-relay
25. [ ] client-design
26. [ ] items-client
27. [ ] chat-client
28. [ ] admin-overlay
29. [ ] signal-flow
30. [ ] image
31. [ ] foundation-notes

## Task brief · analyses

**Problem**

The chat's answers vanish with their session, and nothing a model derives can sit beside files
and records. bound-analyses, standing-analyses, lineage, and chat-client each need an analysis
item: a saved answer or a schema-shaped extraction, held as an item, placed in its context, and
carrying its `origin`, a copy of what produced it, that outlives the session it came from.

**Behaviors**

1. **The type.** Migration 0018 widens `cc_item_type` to `analysis`, and its down narrows it. An
   analysis is an item like any other: listed, read, placed, withdrawn, and deleted as files and
   records are, its blob following the blob protocol as a record's does.
2. **`analysis` table.** One row per analysis, keyed by the item id and deleted with the item,
   holds `origin`, with its cited occurrences as a jsonb array in the chat citations' shape
   (`{"handle", "occurrences"}`). Session, turn, and cited item ids are plain values with no
   foreign key, so deleting a session, context, or cited item leaves the analysis whole.
3. **Saving an answer.** A route under a session takes the turn's `seq` and an optional name,
   and answers 201 with the item and a `Location` of `/api/items/{id}`. The content is the
   turn's answer text byte for byte, citation marks such as `[h3]` kept as written, with media
   type `text/markdown; charset=utf-8`; with no name given, the name is `answer-<seq>.md`. Its
   `origin`: context id, session id, turn seq, the person's messages the answer answered, the
   system prompt, the served model, and the turn's citations, each handle with its occurrences,
   so a client resolves the marks from `origin` alone. An unknown context, session, or turn is
   404; a malformed id or seq is 400; a turn with no answer text is refused with 400. Saving
   changes neither the session's saved flag nor its expiry.
4. **Placement.** A new analysis is placed by reference in its context in the item's
   transaction, emitting `mikoshi.context.item.added`, when that context is explicit. Under a
   query context nothing is placed, and the analysis is reachable through `/api/items`.
5. **The extraction tool.** A fourth chat tool, `extract`, takes a name, an instruction, a JSON
   Schema, and covered item ids. It reads each item's chunk texts in chunk order as `read`
   returns them, capped in total by `agent.extract_text_cap` (env override
   `MIKOSHI_AGENT_EXTRACT_TEXT_CAP`, refused at startup when non-positive), and calls the model
   with go-ai's `JSONSchemaFormat{Strict: true}`. Output that decodes as a JSON object becomes
   an analysis whose content is that JSON, `application/json`, saved while the tool runs with no
   approval. The tool output is the new item's id and its JSON. Its `origin`: context id,
   session id, no turn, the instruction, the schema, the served model, and one cited occurrence
   per chunk given. An extraction stands if the answer is later cancelled.
6. **Extraction refusals**, each an error output the model reads, saving nothing: an item the
   context doesn't cover, an item with no chunks, a malformed schema or argument, and output
   that isn't a JSON object.
7. **Session-free service.** Extraction is a chat service method taking a context, items,
   instruction, and schema, with no session; the tool calls it with its session. It has no
   route.
8. **Created event.** `mikoshi.item.created` for an analysis carries `type` `analysis` and an
   `origin` member: context id, session id, turn seq (absent for an extraction), served model,
   and the cited occurrences. Prompt text, messages, and schema stay in the database. The root's
   events note says so, on this task's branch.
9. **Reads.** `GET /api/items/{id}` for an analysis includes its `origin`; paged reads leave it
   out and stay unchanged.
10. **Live tier**, gated on the agent endpoint: an extraction through Torii's `agent` alias
    (vLLM 0.34.0) returns schema-conforming JSON under strict structured output.
11. **Documentation.** The items doc's "file or record" lines (The model, Events) name analyses,
    and the doc gains the analysis, its `origin`, and placement; the chat doc gains the save
    route and `extract` in its tool list, and the `agent` block gains `extract_text_cap`. The
    capability map marks Analyses built.

**Test seams**
- The items domain service and store for the analysis type, its row, placement, and events.
- The chat domain service: saving a turn, the session-free extraction, and `extract` against
  `aitest` with tool calls scripted as `aitest.RawReply` frames.
- The save route and `GET /api/items/{id}` in the integration tier, the created event read from
  the stream.
- Configuration's finalize for `extract_text_cap`.
- `mise run check`, `mise run integration` in capstone-mikoshi; capstone-data-intelligence's
  check.

**Slices**
1. **Upgrade capstone-mikoshi**: go-messaging v0.6.0 → v0.7.0, with nats/v0.7.0 and
   postgres/v0.6.0 moved together, and jdx/mise-action v5.3.0 → v5.4.0. Done when
   `mise run currency` exits 0 or reports only held items, with `mise run check` passing.
2. **The analysis item**: migration 0018, the `analysis` table, creation with `origin`,
   placement, the created event's `origin` member, and the single read's `origin` (1, 2, 4, 8,
   9), and the events note on capstone-data-intelligence's branch.
3. **Saving an answer**: the save route and its refusals (3).
4. **Extraction**: `extract_text_cap`, the session-free method, the tool, its refusals (5–7).
5. **The live tier** (10).
6. **Documentation** (11).

**Out of scope**
- Approval before an extraction saves, proposals, and bound sub-agents (`bound-analyses`).
- Rerunning an analysis from its `origin` (`standing-analyses`); lineage reads (`lineage`).
- Extraction or saving by route outside a chat; any client view (chat-client, items-client).
- Validating output against the schema in Mikoshi; a JSON Schema library.
- Any change to go-ai, go-messaging, sqlate, or Torii.

**Door**

Two-way. The branches revert, and migration 0018 has its down, though the down fails while an
analysis row exists, so a revert after use deletes analyses first. The `origin` member enters
the root's events note, which `event-relay`, `signal-flow`, and `lineage` read, so renaming it
later means editing that note too.


## Decisions

- capstone: contracts (`chunks`, `protocol`, `events`) are designed in `.foundation` at capstone-data-intelligence; Bunrei and Mikoshi build against them, and a task that reads one opens its summary with "Waits on".
- capstone: Bunrei's `client` module is released by tag (`client/v0.1.0` at `api`); Mikoshi imports the published version, never a replace directive.
- capstone: the SSE tasks are Mikoshi's (moved from `.bunrei`, which keeps docproc, docinfer, and go-messaging).
- signal boundary: a model's token stream travels as direct SSE inside the one request that asked for it; only committed outcomes become go-messaging events (one per committed turn or analysis, with lineage); live views read events, never streams. Rejected: token deltas on go-messaging (a JetStream ack per publish, an outbox row and transaction, retention, lost cancellation).
- SSE layering: the codec is go-core's `sse` package, and the HTTP writer is go-web-sdk's `EventStream`. Rejected: a Mikoshi-local relay package, tmaxmax/go-sse, r3labs/sse.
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
- event-extensions: go-core names no extension and derives none; `ingest` sets `causationid` from the batch in Mikoshi's own code, as the `correlation` package sets `correlationid`. Rejected: correlation constants and a causing-event helper in go-core.
- event-extensions: go-core's envelope stays standard-library-only. Rejected: CloudEvents sdk-go v2.16.2 (no correlation helper; would replace the envelope every consumer reads).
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
  chunk key, span); the chat's citations carry them, and `lineage` reads them.
- hybrid-search: the integration package imports no `internal/*`, so its embedder cases run
  through the service process, and the live test runs only when `MIKOSHI_INTEGRATION_EMBEDDING`
  names an endpoint.
- hybrid-search: `embedding.model` is the name the endpoint serves the model under: a Torii alias's name (`embedding`, set in `config.local.json`), whose `/v1/models` entry carries the served model as `root`; the model's own name for a direct endpoint.
- context-chat: the agent loop lives in Mikoshi's `sdk/` (packages in Mikoshi's module importing
  no Mikoshi package, held by the check) over go-ai's `GenerateStream` and `Accumulator`, shaped
  to graduate into go-ai for the harness goal. Rejected: eino, langchaingo, Genkit, ADK-Go (each
  its own model client), and a go-ai loop now.
- context-chat: every message goes through the session's queue, and one sent during an answer
  answers 202 and joins that answer (docs/chat.md, "Messages and the queue"). Rejected: 409, and
  delivery only after the answer ends.
- context-chat: Mikoshi stays on HTTP/1.1; HTTP/2 comes from a TLS ingress in `.showcase`
  `services`. Rejected: h2c (no browser speaks it), TLS in Mikoshi.
- context-chat: the default system prompt is the `agent` block's; `agent-prompt` adds the stored
  override.
- context-chat: only a person's request crosses a context boundary; the model may propose a bound
  analysis, which runs only on the person's approval (`bound-analyses`). Replaces the "consider a
  context-bound sub-agent" Decision.
- context-chat: the tool permission policy (allow, deny, ask per tool and argument, with
  pre-authorized and denied target contexts) is proven in `sdk/` in `bound-analyses` and
  graduates into go-ai with the loop.
- analyses: an analysis's `origin` is a copy (context, session, and turn ids as plain values, no
  foreign key; messages or instruction and schema; system prompt; served model; cited
  occurrences) in a one-row `analysis` table keyed by the item id. Rejected: a reference to the
  session turn, a citations table, W3C PROV-JSON.
- analyses: an extraction's content is the model's JSON object; conformance rests on strict
  structured output, and Mikoshi checks only that it is a JSON object. Rejected:
  santhosh-tekuri/jsonschema v6.0.3.
- analyses: extraction is a chat service method that loads no session, which `standing-analyses`
  reruns from `origin`; it has no route, and `extract` saves without approval (`bound-analyses` may
  make it ask).
- analyses: `Extract` requires a session id (`analysis.session_id` is NOT NULL) though it never
  reads the session; `standing-analyses` settles whether a session-less rerun relaxes it.
- analyses: each chat turn records its served model (`chat_turn.model`), which a saved answer's
  origin names; a turn from before migration 0020 falls back to the model served now.
- analyses: an extraction numbers its own handles (`h1`, `h2`, …) per chunk sent, apart from the
  session's handles; its content carries no marks.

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
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml, `analyses`: the summary reads
  "origin" in place of "provenance".
- go-ai · next-minor list: `aitest.ChatReply` scripts tool calls; `ChatRequest` decodes `tools`
  and a tool message's `tool_call_id`. go-ai exports no JSON codec for `protocol.Item`, so
  Mikoshi's chat keeps its own Open Responses-shaped codec (`domain/chat/entities.go`), and
  `protocol.Usage` has no JSON tags.
- go-web-sdk · next-minor list: `EventSender` refuses every send once the stream's context ends,
  so a service can't send a final event at drain. Mikoshi's chat writes its shutdown `error`
  itself with go-core's `sse.Encoder` after `Serve` returns (`domain/chat/handler.go`); a
  final-event hook on `EventStream` would carry it.
- capstone-bunrei · goal record: override-library sharing is decided at whichever of `.bunrei`
  `prompts` and `.mikoshi` `agent-prompt` is planned first.
