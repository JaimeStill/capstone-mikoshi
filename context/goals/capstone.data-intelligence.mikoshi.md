# goal · capstone.data-intelligence.mikoshi

- **State:** building
- **Task:** context-tools
- **Branch:** context-tools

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

## Task brief · context-tools

This task is `context-chat` in the brief's words; the manifest renames `context-tools` at sync.

**Problem**

Mikoshi can search a context, but there is no chat that reasons over a context. chat-client,
analyses, and spike-go-harness each need an agent that sees only the selected context: a
tool-calling loop on Torii's `agent` alias, with stored sessions, its answer streamed as SSE, and
each model call committed as an event. go-ai has the model client, tools, and stream folding, but
no loop. The agent frameworks (eino, langchaingo, Genkit, ADK-Go) each bring their own model client
beside go-ai, and whether go-ai carries a loop is for the harness intake to decide later. So
Mikoshi writes the loop under an `sdk/` boundary, shaped to graduate into go-ai.

**Behaviors**

1. **`sdk/` boundary.** The agent loop, its tool contract, and the session store interface live
   under `sdk/`. They import go-ai and the standard library, and no Mikoshi package; the check
   refuses such an import, and STANDARDS.md states the rule.
2. **The loop.** Given a session's items, a system prompt, and tools, the loop:
   - streams a model call through go-ai's `GenerateStream` and folds it with `Accumulator`;
   - runs the model's tool calls, appends their outputs, and calls the model again until an
     answer has no tool calls;
   - refuses an unknown tool name or malformed arguments by sending an error as that call's
     output, never by ending the answer;
   - ends with an `error` once the configured most model calls per answer is reached.
3. **`agent` configuration block**, each field env-overridable:
   - `base_url`, `model` (`agent`), `token`, timeout, and the default system prompt;
   - the most model calls per answer, the lease duration, and the read tool's and the turn
     event's text caps.

   The token is filled from `AI_GATEWAY_TOKEN` as embedding's is. Startup refuses, naming the
   field: a malformed URL, a non-positive value, or a lease shorter than the timeout. With no
   `base_url`, the message route answers 503 and the session routes still work.
4. **Sessions.** A session belongs to one context and is deleted with it. It stores its turns in
   order. Each model call appends one turn, holding its output items and its tool outputs, in the
   transaction that writes its event (behavior 9). Any replica serves any session.
5. **Session routes**: create under a context (201); page a context's sessions; read a session
   with its turns; save and unsave a session. An unknown context or session is 404, and a
   malformed ID is 400.
6. **Expiry.** A new `sessions` reclaimer on the sweeper deletes sessions idle longer than its
   `age`, 30 days by default, skipping saved sessions and sessions under a live lease. Its fields
   take the sweep block's overrides.
7. **Tools.** `search` calls `search.Service.Search` on the session's context; `list` pages the
   context's covered items; `read` returns an item's metadata and its chunk texts in chunk order,
   capped. Each tool refuses an item, context, or argument outside the session's context with an
   error output, and none needs approval.
8. **Message route.** A person's message to a session, with no live lease, takes the lease and
   answers 200 with an event stream; while another request holds the lease, it is queued and
   answers 202; an empty message is 400. The lease is renewed on each model call and released
   when the answer ends, and a lease left by a dead replica expires. Before each model call, the
   lease holder adds the queued messages, in order, after that step's tool outputs. When the
   answer has ended with messages still queued, it starts the next turn on the same stream. A
   message whose stream dropped waits for the session's next request, which takes it ahead of its
   own.
9. **Turn event.** Each committed model call emits one `mikoshi.chat.turn.committed` through the
   outbox, subject the context ID, data: the session ID, `took_ms`, `usage`, the served model, the
   tool calls by name, the citations, and the answer text, capped well under 1 MB. The root's
   events note lists the type.
10. **Stream events.** In order: `message_started` for each person's message the loop takes; text
    deltas; `tool_call` and `tool_result`; `turn_committed`; and a final `done` or `error`.
11. **Citations.** Each search hit and read result in a tool output carries a handle. A turn's
    citations are the occurrences (item, source kind, chunk key, span) whose handles its answer
    uses; a handle no tool in the session returned is dropped.
12. **Cancellation and drain.** A client disconnecting cancels the model call. At shutdown, the
    stream ends with an `error` naming the shutdown, and the handler returns within its context.
    In both cases the unfinished call appends no turn and emits no event, and the lease is
    released.
13. **Live tier**, gated on an agent endpoint: a tool call through Torii's `agent` alias
    completes, and gpt-oss accepts a user message placed after tool outputs. If gpt-oss refuses
    it, the session escalates; delivering queued messages only after the answer ends is the
    planned fallback.
14. **Documentation.** The docs describe the chat, sessions, the stream's events, the tools'
    scope, the `agent` block, and the ingress rules: no buffering of `text/event-stream`, and an
    idle timeout above the 15 s keepalive. The capability map marks the chat built.

**Test seams**
- The loop over go-ai's client against `aitest`, with tool calls scripted as `aitest.RawReply`
  frames.
- The chat domain service (sessions, tools, the message's run) and the session store.
- The session and message routes in the integration tier, the turn event read from the stream.
- Configuration's finalize for `agent` and the `sessions` reclaimer.
- `mise run check`, `mise run integration` in capstone-mikoshi; capstone-data-intelligence's
  check.

**Slices**
1. **The `sdk/` loop**: the tool contract, the loop, the session store interface, and the check's
   import rule with its STANDARDS.md line (1, 2).
2. **Configuration and sessions**: the `agent` block, the session migration and PostgreSQL store,
   the session routes, cascade with the context, the reclaimer (3–6).
3. **Context tools**: search, list, read, and their refusals (7).
4. **The chat stream**: the message route, the lease, the stream's events, citations,
   cancellation and drain (8 without queueing, 10–12).
5. **The turn event**: the event through the outbox, and the root's events note on its branch (9).
6. **Queued messages and the live tier**: the queue, 202, pickup before each call, the next turn
   on the same stream, the gated live test (8, 13).
7. **Documentation** (14).

**Out of scope**
- The analysis item type, provenance, saving an answer, the extraction tool (`analyses`).
- Approval, proposals, bound sub-agents, and the tool permission policy (`bound-analyses`).
- The event-history tool (`context-history`) and the stored prompt override (`agent-prompt`).
- Deleting a session by request; any client view (chat-client).
- HTTP/2, TLS, and an ingress; any change to go-ai, go-web-sdk, or Torii.

**Door**

Two-way. The branches revert, and the migration has its down. The new event type enters the root's
events note, which `event-relay` and `signal-flow` will read, so renaming it later means editing
that note too.

## Progress

slices 7/7 committed · standards — · spec — · editor —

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

- context-chat: the agent loop lives in Mikoshi's `sdk/` (packages in Mikoshi's module importing
  no Mikoshi package, held by the check) over go-ai's `GenerateStream` and `Accumulator`, shaped
  to graduate into go-ai for the harness goal. Rejected: eino, langchaingo, Genkit, ADK-Go (each
  its own model client), and a go-ai loop now.
- context-chat: sessions are stored in PostgreSQL behind `sdk/`'s session store interface; any
  replica serves any session; each model call appends one turn. Rejected: the client resending
  the transcript.
- context-chat: idle sessions expire after 30 days by default through the `sessions` reclaimer,
  except saved ones; a context's sessions are deleted with it.
- context-chat: a session-row lease names the replica running the loop: renewed each model call,
  released at the end, expiring with a dead replica.
- context-chat: a message sent during an answer is queued (202) and delivered before the next
  model call after tool outputs, or starts the next turn on the same stream, announced by
  `message_started`. Rejected: 409; delivery only after the answer (the fallback if gpt-oss
  refuses).
- context-chat: one `mikoshi.chat.turn.committed` per model call, subject the context ID, carrying
  `took_ms`, `usage`, the served model, tool names, citations, and capped text.
- context-chat: the chat stream ends with `done` or `error`; at shutdown or disconnect the model
  call is cancelled and commits no turn.
- context-chat: Mikoshi stays on HTTP/1.1; HTTP/2 comes from a TLS ingress in `.showcase`
  `services`. Rejected: h2c (no browser speaks it), TLS in Mikoshi.
- context-chat: the default system prompt is the `agent` block's; `agent-prompt` adds the stored
  override.
- context-chat: tool calls are scripted with `aitest.RawReply` frames; go-ai's `aitest` gains tool
  calls at its next minor.
- context-chat: only a person's request crosses a context boundary; the model may propose a bound
  analysis, which runs only on the person's approval (`bound-analyses`). Replaces the "consider a
  context-bound sub-agent" Decision.
- context-chat: the tool permission policy (allow, deny, ask per tool and argument, with
  pre-authorized and denied target contexts) is proven in `sdk/` in `bound-analyses` and
  graduates into go-ai with the loop.
- context-chat: `context-tools` splits into `context-chat`, `analyses`, `bound-analyses`,
  `context-history`, and `agent-prompt`.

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
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: rename `context-tools` to
  `context-chat` with the new summary; add `analyses`, `bound-analyses`, `context-history`,
  `agent-prompt` after it in `order`; `admin-overlay` reads `agent-prompt`; `items-client` and
  `chat-client` name `analyses` and `context-chat`.
- coordinator · roadmap/capstone.data-intelligence.showcase.toml, `services`: a TLS ingress
  speaking HTTP/2 to the browser, no buffering of `text/event-stream`, idle timeout above 15 s.
- go-ai · next-minor list: `aitest.ChatReply` scripts tool calls; `ChatRequest` decodes `tools`
  and a tool message's `tool_call_id`.
- coordinator · roadmap/experiment.harness.spike-go-harness.toml: reads Mikoshi's `sdk/` loop,
  session store, queued messages, and (after `bound-analyses`) its approval primitive and
  permission policy as design input.
- capstone-bunrei · goal record: override-library sharing is decided at whichever of `.bunrei`
  `prompts` and `.mikoshi` `agent-prompt` is planned first.
- coordinator · docs/data-intelligence.md, "Data contexts": names the sessions, and that only a
  person's request crosses a context boundary.
