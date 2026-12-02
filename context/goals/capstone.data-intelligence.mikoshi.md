# goal · capstone.data-intelligence.mikoshi

- **State:** building
- **Task:** event-relay
- **Branch:** event-relay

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
15. [x] bound-analyses
16. [x] subagent-orchestration
17. [x] context-history
18. [x] ingest
19. [x] client-design
20. [x] items-client
21. [x] chat-client
22. [x] web-regions
23. [x] scroll-regions
24. [x] search-client
25. [x] bunrei-dev
26. [x] rules-client
27. [x] relay-race
28. [ ] event-relay
29. [ ] signal-flow
30. [ ] chat-usage
31. [ ] narrow-layout
32. [ ] agent-prompt
33. [ ] pgvector-types
34. [ ] space-switch
35. [ ] standing-analyses
36. [ ] lineage
37. [ ] admin-overlay
38. [ ] foundation-notes

## Task brief · capstone.data-intelligence.mikoshi · event-relay

**Problem**

The live views need one stream of Mikoshi's events and of Bunrei's stages for the jobs Mikoshi
submitted, and the browser reaches only Mikoshi. The relay is stateless per replica, so any
replica resumes any read from its cursor. Today Mikoshi reads no `Last-Event-ID`, go-core can't
write an event as a CloudEvents JSON document, and go-messaging can't tell which stream it reads:
both of its follows retry forever on a deleted stream.

After `stack:reset`, three things go wrong:
- a stored cursor resumes partway into unrelated events;
- the chat's history cursors fail the same way;
- an ingest in flight never ends.

**Behaviors**

1. go-core's `event` package encodes a valid event as a CloudEvents 1.0 JSON-format document
   and decodes one back, carrying every attribute and extension the binary codec carries.
2. go-messaging's `History.Info` returns the stream's `StreamInfo{Created, LastSequence}` from
   the memory and nats brokers.
3. `FollowStream` and `Journal.Follow` take a `Created` option. When either one finds its stream
   deleted, or with another creation time, it yields an error wrapping
   `messaging.ErrStreamReplaced`, marked `event.Permanent`, and ends. A zero `Created` means the
   stream as found at start.
4. `GET /api/events` serves web-app-sdk's SSE wire contract:
   - each event's `id:` is its cursor;
   - its `data:` is behavior 1's JSON document;
   - each `type` query parameter limits the read, on both streams.
5. A read merges `MIKOSHI` with the events of Mikoshi's jobs from `BUNREI_JOBS`.
   - Without a cursor, it starts at each stream's oldest event.
   - With `Last-Event-ID`, it resumes after each stream's sequence, with no gap or duplicate.
   - Each stream keeps its order. When both have an event ready, the earlier `time` goes first,
     `MIKOSHI` on a tie.
6. The cursor is `<MIKOSHI created ns>:<seq>:<BUNREI_JOBS created ns>:<seq>`. It is refused
   whole, at 400 with problem type `urn:standards-lab:problem:unknown-cursor`, when it is
   malformed, when either creation time differs from its stream's, or when either sequence is
   past its stream's `LastSequence`.
7. A Bunrei job's events are sent only when its id is an `ingest.job_id`, or when its `queued`
   names the `sha256` of content Mikoshi holds under the configured profile. The read
   remembers the jobs it has matched.
8. When a stream under a live read is recreated or deleted, the read ends without writing
   more. The client's reconnect gets the 400, or a 503 while the broker isn't ready.
9. With ingest off, a read serves `MIKOSHI` alone, and the Bunrei half of its cursor is `0:0`.
   With ingest on, a `0:0` half reads from Bunrei's oldest event.
10. Past `events.max_reads` concurrent reads on a replica (default 64), a new read gets 503.
    The docs record the default as provisional, for `signal-flow` to tune from its latency
    measure.
11. A read returns once its request or the run context ends, so a drain exits 0.
12. The chat `history` tool's cursor is `<MIKOSHI created ns>:<seq>`. One with another
    creation time, or a bare sequence, fails the tool call with an error telling the model to
    read without a cursor.
13. Ingest stores the creation time of `BUNREI_JOBS` beside `follow_cursor`. A follow that
    yields `ErrStreamReplaced` ends its ingest failed, through the existing dead-letter path,
    with an error naming the recreated stream.

**Test seams**

- go-core `event`'s unit tests round-trip events through the JSON format and check it against
  the CloudEvents spec's examples.
- go-messaging's `messagingtest.RunHistory` and the journal conformance cases cover `Info` and
  each follow's `ErrStreamReplaced`, on a stream recreated mid-follow and on a mismatched
  `Created` at start. The memory broker runs them through a recreate hook.
- Mikoshi's integration suite reads over HTTP with go-core's `sse` decoder. Its harness can
  recreate either stream, and its fake Bunrei appends one job that Mikoshi didn't submit. The
  suite proves behaviors 4 through 11 and 13.
- `domain/chat`'s history tool, with scripted SQL and the memory broker.
- Proof: in the integration tier, one read shows a created context and its item's Bunrei
  stages in order and resumes from its last cursor with no gap or duplicate. A cursor taken
  before its stream was recreated is refused as unknown.

**Slices**

1. **Upgrades.** go-core and go-messaging each take claude-plugins 0.26.0 and mise-action
   v5.5.0. Done when currency exits 0 and the check passes, in each repository.
2. **The JSON format** in go-core `event`, proving behavior 1. **Checkpoint:** SHIP tags
   go-core `v0.15.0`.
3. **Stream identity**: `StreamInfo` and `History.Info` in the base module, memory, and nats.
   The changelog marks it Breaking for implementers. Proves behavior 2.
4. **Follows that know their stream**: the `Created` options, `ErrStreamReplaced`, the memory
   recreate hook, the nats checks, the conformance cases, and the docs. Proves behavior 3.
   **Checkpoint:** SHIP tags `v0.10.0`, then `nats` requires it on `event-relay-infer` and is
   tagged `nats/v0.10.0`.
5. **Mikoshi on the new tags**, with no replace directive, and the history cursor. Proves
   behavior 12.
6. **The relay over `MIKOSHI`**: the route, the cursor and its refusals, the type filters,
   the live close, the 503s, the read cap, the drain, and ingest off. Proves behaviors 4, 8
   through 11, and 6 for `MIKOSHI`.
7. **Mikoshi's Bunrei jobs**: the `ingest.job_id` index, job matching, the merge by `time`,
   and the Bunrei half of the cursor. Proves behaviors 5 through 8.
8. **Ingest on a recreated stream**: the migration that stores the stream's creation time,
   and the follow's end through the dead-letter path. Proves behavior 13.
9. **Prose**: Mikoshi's docs on the relay, stack, chat, ingest, and config; the capability
   map; and the README.
10. **The events note, at SHIP**: capstone-data-intelligence `context/events.md`, "The
    browser's transport", gains that the relay serves Mikoshi's Bunrei job subjects at
    `/api/events`, and that its cursor carries each stream's creation time and is refused once
    a stream is recreated. It lands on an `event-relay` branch there if the repository is free
    and no session holds it; otherwise it is handed to the session that holds it; otherwise it
    is left for sync.

**Out of scope**

- Scope parameters on `/api/events`, which belong to `signal-flow`.
- Client views, and the browser and live test tiers.
- web-app-sdk.
- `Scan` on a recreated stream.
- The postgres module.

**Door**

- One-way: the tags go-core `v0.15.0`, go-messaging `v0.10.0`, and `nats/v0.10.0`, including
  the break `History.Info` makes for implementers.
- Two-way: the route, the cursor format, and the read cap, until `signal-flow` reads them; and
  the migrations.

**Release**

- go-core `v0.15.0`
- go-messaging `v0.10.0`
- go-messaging `nats/v0.10.0`

## Progress

slices 8/10 committed · standards ✓ (libs) · spec ✓ (libs) · editor ✓ (libs) · brief 1 accepted, released (1: go-core 81f3f18, go-messaging 0c36025; 2: go-core 0e02696; 3: go-messaging 6c0bbef; 4: go-messaging afb76d6; 5: 5282eae, 4e0b481; 6: eebcc17; 7: 7743660; 8: 7474d11; 9 in the editor pass)
- plan: rounds 1–3; round 3 folded the backlog notes in, and moved the JSON format to go-core.
- brief 1 covers slices 1–4 (go-core, go-messaging); SHIP releases go-core v0.15.0, then
  go-messaging v0.10.0 and nats/v0.10.0 on `event-relay-infer`; slices 5–9 follow on Mikoshi.
- brief 1 accepted. SHIP: go-core #47 merged, v0.15.0 released; go-messaging #35 merged, v0.10.0
  released; #36 (`event-relay-infer`) merged, nats/v0.10.0 released. Slice 5 next on Mikoshi.
- standards (Mikoshi) ✓ 8929377. spec round 1: 3 gaps (Bunrei half passed through unchecked;
  integration lacks 5–10 cases; proof resume not from the last cursor) → implementer.
- spec gaps closed 68cbf30. Escalation: an idle nats follow misses a recreated stream; fix as
  nats/v0.10.1? yes. Mikoshi exits 1 when MIKOSHI is recreated (ingest reactor's durable
  consumer deleted): fix in this task (architect: yes, not backlog).
- go-messaging `event-relay-fix`: db090d7, cce66c6 (Release nats/v0.10.1), 18d1906 standards;
  spec ✓. Escalation: a consumer deleted with its stream unchanged rebinds? no — rebind only on
  a recreated stream (architect).
- rebind narrowed aa95d91. Brief 2 accepted: go-messaging #37 merged, nats/v0.10.1 released.
  Mikoshi on nats/v0.10.1 ff09b38 (survives MIKOSHI recreated; idle read ends across a
  reconnect: the v0.10.0 hang needed a live event and a reconnect, not stored-only).
- standards 1967ca1. spec round 2: round-1 gaps closed; 2 seam gaps (content match and a
  Bunrei type filter only in unit tests; proof's item not in its context) → implementer.
- slice 8 decided: `ingest.follow_created` is stored to the microsecond and compared so (NATS
  reports ns); the first follow records it under the record's lock.
- slice 7 decided: job id is the event's `correlationid`; held content is an `item` with the
  sha256; events owns its two statements; a read without Bunrei types never checks that half;
  foreign events don't advance the Bunrei half; a match's database error ends the read.
- slice 6 decided: `domain/events`; a malformed cursor is refused before `Info`; types outside
  `mikoshi.` drop from MIKOSHI's filter; a replaced stream ends the read unlogged.
- slice 5 decided: root package `cursor` (`Position`, `Parse`) holds `<created ns>:<seq>`, shared
  by the history tool and the relay.
- slice 2 decided: JSON data not byte-exact under `data` goes to `data_base64`; null is absent;
  non-JSON data in `data` kept as text; bool and int extensions decode as text.
- slice 3 decided: nats `Info` on a deleted stream wraps `jetstream.ErrStreamNotFound`, no new sentinel.
- slice 4 decided: nats follows run their own pull consumer (the ordered consumer silently
  rebinds to a recreated stream); `RunHistory` requires `Recreate()` (breaking for conformance
  tests); memory has no delete state; its consumers restart at the recreated log's start.

## Decisions

- capstone: contracts (`chunks`, `protocol`, `events`) are designed in `.foundation` at capstone-data-intelligence; Bunrei and Mikoshi build against them, and a task that reads one opens its summary with "Waits on".
- capstone: Bunrei's `client` module is released by tag (`client/v0.1.0` at `api`); Mikoshi imports the published version, never a replace directive.
- signal boundary: a model's token stream travels as direct SSE inside the one request that asked for it; only committed outcomes become go-messaging events (one per committed turn or analysis, with lineage); live views read events, never streams. Rejected: token deltas on go-messaging (a JetStream ack per publish, an outbox row and transaction, retention, lost cancellation).
- SSE layering: the codec is go-core's `sse` package, and the HTTP writer is go-web-sdk's `EventStream`. Rejected: a Mikoshi-local relay package, tmaxmax/go-sse, r3labs/sse.
- evidence 15: the browser's transport is Mikoshi's SSE relay (`event-relay`), which also serves
  the job subjects of the jobs Mikoshi submitted from Bunrei's job stream, so the live views see
  Bunrei's stages through Mikoshi; `ingest` re-raises none of them. Rejected: re-raising each
  stage event into Mikoshi's stream (an outbox row per `inference`).
- store: each embedding space is registered by its own migration, so adding a space means a Mikoshi release. Rejected: runtime registration issuing DDL outside the migration history.
- store: the schema check caches its readiness for a few seconds, so `/readyz` trails an out-of-band schema change by that long.
- browser-upload: web-app-sdk's own `./upload.js` is the draft-16 browser client, and
  `Client.upload` stays the one-request upload. Rejected: tus-js-client (it stops at draft-05 and
  sends no digests), and a method on `Client`.
- browser-upload: web-app-sdk pins Go and a test-only Go module requiring go-web-sdk's upload
  release, whose handler is the client's interop peer. A draft revision moves go-web-sdk's
  `DraftRevision`, web-app-sdk's `DRAFT_REVISION`, and the module's requirement together.
  Rejected: a test server command in go-web-sdk, and tusd as the peer (v2.10.4 speaks interop
  versions 3–6 only).
- items: a record keeps no link to the files it annotates.
- items: the covered read collects each query context's matches in Go on every request, paging
  the item projection 500 at a time, because sqlate ANDs filters only; its cost grows with the
  matches, and search's scope reads the same set. `retrieval` may revisit it.
- event-extensions: go-core's envelope stays standard-library-only. Rejected: CloudEvents sdk-go v2.16.2 (no correlation helper; would replace the envelope every consumer reads).
- context-events: `standing-analyses` resolves a deleted item's contexts itself, since `mikoshi.item.deleted` carries only `{"id"}` and the references it withdraws emit none.
- sse-writer: a handler on `EventStream.Serve` must return once its context ends, or the drain outlasts `ShutdownTimeout` and `Service.Run` exits 1. Rejected: a run context the caller passes to `Serve`.
- sse-writer: `Last-Event-ID` is left for the handler to read.
- sse-writer: `middleware/rate-limit`'s go-core `v0.14.0` and go-web-sdk `v0.19.0` bumps stay Unreleased, and no rate-limit tag ships with `v0.20.0`.
- go-ai-sse: a sub-module that must require its base's new tag moves at a checkpoint in the same
  session, after SHIP tags the base, on `<slug>-infer`. Rejected: a separate task.
- hybrid-search: RRF in Go over a lexical and a nearest-neighbour ranking, keyed by chunk text
  SHA-256, in one read-only transaction. Rejected: SQL-side fusion, ParadeDB `pg_search`,
  VectorChord-bm25 (each a new native-tier extension).
- hybrid-search: the `search` block's tuning is startup configuration, never admin-edited.
- hybrid-search: space-switch's activation command sets `embedding_space.active`. Rejected: the
  active space as configuration.
- hybrid-search: the service always embeds the query, with the space row's `query_prefix` and
  go-ai's `InputNone`; a caller passes no vector. Rejected: a go-ai `EmbeddingProfile` in
  configuration.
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
- context-chat: Mikoshi stays on HTTP/1.1; HTTP/2 comes from a TLS ingress in `.showcase`
  `services`. Rejected: h2c (no browser speaks it), TLS in Mikoshi.
- context-chat: the default system prompt is the `agent` block's; `agent-prompt` adds the stored
  override.
- analyses: an analysis's `origin` is a copy (context, session, and turn ids as plain values, no
  foreign key; messages or instruction and schema; system prompt; served model; cited
  occurrences) in a one-row `analysis` table keyed by the item id. Rejected: a reference to the
  session turn, a citations table, W3C PROV-JSON.
- analyses: an extraction's content is the model's JSON object; conformance rests on strict
  structured output, and Mikoshi checks only that it is a JSON object. Rejected:
  santhosh-tekuri/jsonschema v6.0.3.
- analyses: extraction is a chat service method that loads no session, which `standing-analyses`
  reruns from `origin`; it has no route.
- analyses: `Extract` requires a session id (`analysis.session_id` is NOT NULL) though it never
  reads the session; `standing-analyses` settles whether a session-less rerun relaxes it.
- context-chat: a message sent during an answer is queued (202), and an interrupting one joins at the next model-call boundary. Rejected: 409, and cancelling the call or tool in flight.
- bound-analyses: `sdk/agent` decides tool calls by its own allow/deny/ask rules, graduating into go-ai with the loop. Rejected: cedar-go, OPA, casbin (none is a Go standard, and each breaks `sdk/`'s go-ai-and-standard-library-only rule).
- bound-analyses: rules are stored per context, apply down its subtree, and are added and removed at runtime through `/api/contexts/{id}/rules`; target contexts are pre-authorized or denied by rules on `start_subagent`'s `target`. Rejected: startup configuration, a whole-list PUT, rules per session, a global rule set, and a table of source/target pairs.
- bound-analyses: a deny anywhere on the context path wins; within the nearest context with a matching rule, the more specific rule decides (argument-scoped over whole-tool), ask winning at equal specificity.
- bound-analyses: an ask ends the answer with `interaction_required`, and a decisions response resumes it from the stored turns. Rejected: holding the answer open in its stream while it waits for the person.
- bound-analyses: a decision records no approver until v1.auth supplies a subject. Rejected: a name the response supplies, and a configured operator.
- bound-analyses: a bound analysis runs as a child session over the target, its markdown answer placed only in the target. Rejected: an extraction-only bound analysis, and placement in the source context.
- subagent-orchestration: rejected errgroup for `sdk/agent`'s background tasks (outside `sdk/`'s imports; cancels siblings on the first error), and a `start_subagent` call that blocks until its sub-agent answers.
- subagent-orchestration: rejected queuing a start over `agent.max_subagents`, sub-agents outliving their answer's request, nested sub-agents, a lease per child, a 409 or a route per child for a person's message, deciding a sub-agent's ask mid-answer, and saving a resumed answer as a version of the first analysis (versions are `standing-analyses`' reruns).
- subagent-orchestration: the sub-agent paragraph (`subagentPrompt`, domain/chat/bound.go) is appended to the main agent's instructions outside `agent.system_prompt` and any `agent-prompt` override, and stays out of an origin's recorded system prompt.
- subagent-orchestration: the model starts sub-agents one call at a time, never in parallel tool calls, and tells the person an analysis is saved before its result arrives, as the live tier saw.
- subagent-orchestration: a `to` message to a sub-agent cut off but not yet swept answers 202 and waits for the session's next answer.
- context-history: Mikoshi reads its events through go-messaging's `History`. Rejected: methods
  on `Journal` (they break its implementers), the outbox table, and a Mikoshi events table.
- context-history: `History` has no start-time option; a reader filters on each event's `time`.
- context-history: the scope is the subtree and the covered items as they stand at the call;
  `interaction.decided` resolves through `chat_session`. A deletion is in scope when an in-order
  replay of the created, moved, added, removed, and deleted events after the latest reset shows
  its id entering. A context the retained stream never placed is out of scope (a miss), as is an
  item only a query filter selected.

- ingest: a failed or cancelled ingest stays so and is never resubmitted; a retry route is
  backlog.
- ingest: content events carry the SHA-256 as subject; the history scope and `standing-analyses`
  resolve it through covered items. Rejected: an event per item, the triggering item.
- ingest: re-chunking and which chunker search reads are `space-switch`'s.

- items-client: the client infers an origin's kind from its fields (`target_context_id` → bound
  analysis, `turn_seq` → saved answer, else extraction), as the API sends no kind; a new origin
  kind (`standing-analyses`) needs a field that tells it apart, or the origin gains a `kind`.
- items-client: a waiting upload resumes only when the person drops the same file again.
  Rejected: keeping the File in IndexedDB.

- chat-client: rejected a dedicated rendering of the `history` tool's output (`sl-event-log` is
  `signal-flow`'s).
- chat-client: rejected resuming an ended sub-agent from a person's message; only the main
  agent's `relay_to_subagent` resumes one.
- chat-client: rejected `save_analysis` alone (the Answers dialog stays), saving the latest
  answer by reference, and ask by default.
- chat-client: rejected a send-mode toggle, and the composer's keys in web-components.
- chat-client: rejected a decisions dialog, partial decisions, and toasts for the page's notices.
- chat-client: rejected an `unsaved_at` column for an unsave.
- chat-client: rejected a local pane element for the flush side pane, and a separate
  web-components task for v0.3.0.
- chat-client: rejected a decisions strip above the composer, and always following an arriving
  answer.
- chat-client: rejected the client parsing a delivered sub-agent result's JSON, and a second
  `start_subagent` output.
- chat-client: rejected `--purple`, `--orange`, and web-foundation's default as the accent for
  now, and an edge bar on the tree's selected row.
- chat-client: rejected plain text for a person's messages, and collapsing the status line.
- signal-flow settles the activity log's design.

- web-regions: the narrow width is 390px at text 100% across the stack, Mikoshi included; the wide
  width stays 1280px. Rejected: 320px (at 100% or 200%), and any 200% text case.
- bunrei-dev: rejected Mikoshi's interactive key and a copy of the root's bulk key for the dev
  stack's Bunrei, which presents its own bulk key.
- bunrei-dev: rejected a `bunrei` compose profile with its own task; plain `stack:up` starts
  Bunrei, since the local overlay turns ingest on.
- bunrei-dev: rejected `db:` aliases for the `stack:` tasks.
- bunrei-dev: rejected copying `compose/postgres/bunrei.sql` into the PostgreSQL image the
  integration and image tiers share.
- bunrei-dev: the local-overlay lifecycle case runs against the fake Bunrei, since an empty
  `MIKOSHI_BUNREI_BASE_URL` doesn't clear the overlay's base URL.
- bunrei-dev: `ingest:live` is a bash script over the running `serve` Mikoshi's HTTP API, as the
  root's is. Rejected: a task wrapping `TestIngest_LiveBunreiLandsTheStandardProfileInSpaceOne`
  (its own Mikoshi on the integration tier), and the task starting Mikoshi itself.
- bunrei-dev: Mikoshi's `dataset` and `dataset:live` run the root checkout's tasks with
  `MIKOSHI_URL` defaulting to `serve`; items wait for `.showcase` `demo-load`. Rejected: copying
  the root's tooling, a doc-only recipe, and dropping `ingest:live`.
- rules-client: a dialog rule keys only on a tool's permission key, one target per rule. Rejected:
  free-text values for other arguments, and several targets per rule.
- rules-client: rejected a key for the Tool rules dialog, a confirm on Remove, and a live-tier
  rules step.
- event-relay: `/api/events` merges `MIKOSHI` with Mikoshi's Bunrei jobs under one cursor
  carrying each stream's creation time, filtered by `type` only; signal-flow adds scope
  parameters and tunes `events.max_reads` (64, provisional). Rejected: one endpoint per stream.
- event-relay: go-core's `event` owns the CloudEvents JSON format. Rejected: Mikoshi-local, sdk-go.

## Pending edits

- coordinator · context/web-client.md (backlog summary at budget), webappgen findings from
  web-shell: with base `/`, `mountClient` emits the not-found and `Mount` branches and a dead
  `strings` import; `doc.go`'s layer list lacks `client.go`; the `# Written by webappgen` header
  breaks comments.md; the browser tier's `ENTRY` and `RENDER_BLOCKING` aren't tied to Go's; the
  client builds twice in the check, again in ci.yml; root `currency` skips `mise -C web run
  currency`. go-web-sdk-template and go-web-sdk ship older `scripts/currency.sh` (no
  Dockerfile scans or HOLDS); sqlate's and go-database's are current. web-app-sdk is the first
  JavaScript library to pin Go.
- coordinator · retro topics:
  - Settle cross-repository references: lint-references can't resolve
    capstone-data-intelligence's `context/chunks.md`, so migration headers link it by GitHub URL.
  - go-database's admin `Verify` checks statements only through a `Seeder`; Mikoshi's checks
    none, so the verify route checks none (Mikoshi checks them at startup, docs/admin.md).
  - sqlate's postgres native forms don't flag full-text search (`@@`, `ts_rank_cd`, `*_tsquery`,
    `to_tsvector`).
  - sqlate doesn't classify PostgreSQL's shutdown errors (57P01, 57P03, EOF on connect) as
    `ErrConnectionFailed`, so Mikoshi's reads answer 500, not 503, during shutdown.
  - The chat's session create, save, unsave, and queue change state but emit no event, despite messaging.md's one-event rule.
  - `domain/chat/history.go` repeats `admin/database.StateReset`'s type as a string.
  - A key issued for a second variable is staged in a scratch copy of the consumer's fnox.toml:
    stage it under the repository's `.agent/state/`, not a session's `/tmp` scratchpad, which is
    purged (until ai-hosting's `hosting key issue` names the variable it writes).
- coordinator · backlog:
  - A Mikoshi reset leaves bucket objects without blob rows, beyond the orphan reclaimer; an
    `OnReset` step could clear them.
  - A cap on one history call's scan (the live tier measured 2,475 entries in 46 ms).
  - An ingest retry route (fresh idempotency ID).
  - Repeated "always allow" approvals of the same call each add a rule, so a context can hold
    duplicates; nothing refuses or merges them.
  - A `start_subagent` rule keeps a deleted target's id in its values (no foreign key), and the
    Tool rules dialog shows it as that id; nothing removes it.
  - The browser test `web/test/browser/rules.test.ts:927` ("the body holds both frames") failed
    on rules-client's PR CI (run 46809393260); a flake to settle.
- coordinator · roadmap/mikoshi-web-graduation.toml: graduate `sl-context-path` (a line breaks
  it only after a `/`, a hyphen and its next letter sharing a `nowrap` span), `sl-tool-rules` (with
  `rule-lists.ts`),
  `sl-filter-editor`, `sl-analysis-origin` and `sl-citations` (with `origin-fields.ts`),
  `sl-call-decisions` (with `pending-calls.ts`), `sl-answer-saves` (with `plain-text.ts`), and
  the notices and session stream services, upload queue, and stored flag (web-app-sdk). Gaps:
  `sl-upload-dropzone` lacks a waiting state and a non-failed message; `DocumentItem` lacks a note
  (placement rides `content_type`); web-app-sdk's upload `Result` hides the completion status;
  `sl-chat-thread` lacks an agent field, citations, and per-item actions; `sl-composer` binds no key and lacks `to`. `sl-answer-saves` focuses its first unsaved name
  field on open. `sl-filter-editor` graduates with search-client's `optional`, `unique`, time
  type (with `local-time.ts`), per-field operators, and value lists. `SearchMatch` lacks a source
  kind and a score; `sl-search-results` marks the whole query as one phrase, not each word.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: scroll-regions' summary gains
  the global Upload dialog; search-client's loses it, says "filters" for "facets", and its proof
  drops the upload half, which scroll-regions' upload tests prove. narrow-layout's summary gains
  a risk: a context path that wraps at 390px still shifts the rows under it once it arrives, as
  its line holds only one line's height while it is read.
- architecture · standards/web-elemental/principles/dialog-focus.md: re-cite Mikoshi at
  scroll-regions' merge (Move and Answers opened on headings at `47edd2f`).
- coordinator · docs/data-intelligence.md, "The presentation": `.showcase` `acceptance` owns the
  scripted recovery; `.mikoshi` `admin-overlay` covers Bunrei's pending prompt-tuning backlog
  edit, which Bunrei's sync drops.
- architecture · standards/go-elemental/principles/construction-and-execution.md: state the
  exception for an interface that must stay standard-library-only (go-web-sdk's
  `upload.Store.Create` takes six positional inputs after ctx: a struct would make
  implementers import go-web-sdk).
- architecture · principles/rolling-currency.md: cover a specification revision a library
  implements (pinned in its source, read from its registry such as datatracker), naming go-web-sdk's `DraftRevision` and web-app-sdk's `DRAFT_REVISION`.
- capstone-data-intelligence · context/events.md (at SHIP, else sync): the relay serves
  Mikoshi's Bunrei jobs at `/api/events`, refusing a recreated stream's cursor.
- coordinator · roadmap: event-relay's `repos` and proof; signal-flow adds
  `/api/events` scopes, tunes `events.max_reads`.
- capstone-data-intelligence · dataset/dataset.json: OPORD v2's (`opord-26-03-v2.docx`)
  `contexts` names `share/operations-planning/exercise-quiet-harbor`, which `.showcase`
  `demo-load` can't resolve once the live move relocates it under `share`; name the moved path,
  or settle placement first.
- go-ai · next-minor list: `aitest.ChatReply` scripts tool calls; `ChatRequest` decodes `tools`
  and a tool message's `tool_call_id`. go-ai exports no JSON codec for `protocol.Item` (Mikoshi keeps
  its own, `domain/chat/entities.go`), and `protocol.Usage`
  has no JSON tags.
- go-web-sdk · next-minor list: `EventSender` refuses sends once the stream's context ends, so
  Mikoshi writes its shutdown `error` with go-core's `sse.Encoder` after `Serve` returns; a
  final-event hook on `EventStream` would carry it.
- go-messaging · next-minor list: go-core v0.15.0, and postgres on v0.10.0; a changed
  `ack_wait` or `max_deliver` refuses startup; the outbox can't enqueue on a work queue.
- web-app-sdk · next-minor list: `Client.stream` drops a non-SSE 2xx body, such as a queued 202.
- sqlate · next-minor list: `sqltest.Recorder` gains a way to wait for its pending responses,
  which Mikoshi's chat domain tests poll.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: bunrei-dev's summary names
  consumer `mikoshi-bunrei`, secret `BUNREI_GATEWAY_TOKEN`, `stack:reset`, `ingest:live`,
  `dataset`, and `dataset:live`; proof "After `stack:up`, …".
- architecture · standards/go-elemental/principles/release-and-ci.md: `stack:up/down/reset` as the
  group for a stack of several services, beside the `db:` example.
- coordinator · context/agent-layout.md, Defects: the go-storage/go-messaging line contrasts with
  the group names once release-and-ci.md changes.
- capstone-data-intelligence · context/stack.md: the host-run Mikoshi recipe adds
  `MIKOSHI_BUNREI_NATS_URL=nats://127.0.0.1:4226`; drop "the overlay already reads Bunrei's job
  stream on 4226" and "when `MIKOSHI_BUNREI_BASE_URL` is unset, ingest is off".
- capstone-data-intelligence · mise.toml: `ingest:live`'s description names
  `MIKOSHI_BUNREI_NATS_URL` beside `MIKOSHI_BUNREI_BASE_URL`.
- ai-hosting · next-minor list: `hosting key issue` takes the variable name it writes.
- capstone-data-intelligence · showcase goal record: `demo-load`'s item load and reset stay
  driven by `MIKOSHI_URL` and tied to no stack port, since Mikoshi's dev stack runs them against
  `serve`.
