# goal · capstone.data-intelligence.mikoshi

- **State:** building
- **Task:** signal-flow
- **Branch:** signal-flow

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
28. [x] event-relay
29. [x] upload-types
30. [ ] signal-flow
31. [ ] chat-usage
32. [ ] narrow-layout
33. [ ] agent-prompt
34. [ ] pgvector-types
35. [ ] space-switch
36. [ ] standing-analyses
37. [ ] lineage
38. [ ] admin-overlay
39. [ ] foundation-notes

## Task brief · capstone.data-intelligence.mikoshi · signal-flow

**Problem**

The client shows no event: `/signals` and an item's stages are placeholders, and no header action
leads to `/signals`. With no cursor, `/api/events` starts at each stream's oldest event, so a live
view would replay up to 30 days of Bunrei's jobs. It also can't narrow a read to one item. Neither
the relay's latency (evidence 15) nor `events.max_reads` (64, provisional) has been measured.
`sl-stage-timeline` has no start, duration, or attempt, and `sl-event-log` drops extensions such
as `layer`.

**Behaviors**

web-components:

1. A timeline stage takes these optional fields:
   - `startedAt`. A complete or failed stage shows its duration, and an active one shows the
     time elapsed, ticking each second. Durations use web-foundation's `formatDuration` in
     `digital` style, in a slot as wide as the widest it holds. The element runs one timer, only
     while an active stage has a start, and stops it on disconnect. A start that doesn't parse
     shows no duration.
   - `attempt`, a positive integer, shown as "Attempt n" in the detail line when above 1.
   - `note`, free text on its own row under the detail line. It wraps to the timeline's width
     and never widens it, and a failed stage shows both its note and its reason.

   Nothing moves or resizes as a stage ticks or advances. The timeline still sends no event,
   holds nothing focusable, and binds no key.
2. `LogEvent` takes `extensions`, a map of names to strings. Each extension shows as a labelled
   line under source, subject, and id, and a long value is cut with an ellipsis.
3. The CHANGELOG's 0.5.0 section lists both additions and the upgrade, and `package.json` gives
   version 0.5.0.

Mikoshi:

4. `GET /api/events` takes `item=<id>`. Its read carries the item's own events, its content's
   events, and the Bunrei events of Mikoshi's jobs for that content, still narrowed by `type`.
   An unknown or malformed id is refused before the stream opens.
5. `GET /api/events` takes `start=end`, which starts the read after each stream's last event
   when the read opens. A `Last-Event-ID` overrides it, so a reconnect resumes from its cursor.
6. An integration measurement, gated on an environment variable, reads `/api/events` with 1, 16,
   64, and 128 reads at once. It logs p50, p95, and p99 from publish to receipt. The relay's
   docs record the result (evidence 15), and `events.max_reads` is set from it.
7. The header gains Signals, bound to `f`, which opens `/signals`. Help lists seven keys.
8. `/signals` reads from the stream's end. Its one region is the latency waterfall of one job,
   by default the latest, chosen from a job select. Seven lanes:
   - upload, from this browser's upload start to `mikoshi.item.created`, shown only for uploads
     made in this browser;
   - queue, from `queued` to `started`;
   - docproc, the span of its events;
   - docinfer, the span of its events;
   - model calls (go-ai to Torii), from each inference's `took_ms`;
   - batch commit (pgvector), from Bunrei's `batch` to `mikoshi.content.batch.committed`;
   - relay to browser, from event time to receipt, as p50 and p95.

   A fixed row shows pressure from job events alone: the jobs queued but not yet started, with
   the oldest one's wait; and each `started` with an attempt above 1, and each `attempt.failed`,
   with its replica. An Events dialog lists every event read in `sl-event-log`, with its
   extensions.
9. An item view's details are followed by a Stages disclosure, open while the ingest runs, which
   holds `sl-stage-timeline` over the item scope:
   - Uploaded, at `mikoshi.item.created`;
   - Queued, at `bunrei.job.queued`;
   - Processing, from `started` to `completed`, with its attempt and its replica as the note,
     which a new attempt re-enters with its own start;
   - Batches committed, its note counting the batches so far;
   - Ingested, or Failed with the reason that `mikoshi.content.ingest.ended` carries.

   The placeholder keeps `standing-analyses` and `lineage`.
10. The live tier uploads a file and watches its stages advance in the item view. It kills the
    dev stack's Bunrei mid-job and starts it again, then expects Processing at attempt 2 and
    `/signals` to show the retry and a bar in each lane it timed. The step is skipped when ingest
    is off.

**Test seams**

- web-components' browser tier:
  - the timeline: ticking without moving, the timer stopping, attempt, note, a start that
    doesn't parse;
  - the log: extensions, and a long value cut.
- Mikoshi's integration tier: the `item` and `start` reads and their refusals, and the gated
  measurement.
- Mikoshi's browser tier, over a fixture SSE route that streams a scripted run, a killed
  replica's attempt 2 included: the key, the waterfall, pressure, the Events dialog, and Stages.
  Unit tests cover the waterfall element.
- Proof: the live tier step (behavior 10) against the dev stack.

**Slices**

1. **web-components upgrade:** claude-plugins 0.26.0, chrome-headless-shell 158.0.8127.91,
   web-foundation dev pin v0.5.1 (the peer stays `^0.5.0`), and jdx/mise-action v5.5.0. Done
   when its currency exits 0 and its check passes.
2. **`sl-stage-timeline`'s start, duration, attempt, and note.** Proves behavior 1. Its
   specimen's overflowing captures: a long note and a reason on one failed stage, and an attempt
   with a running clock, at 390px and 1280px.
3. **`sl-event-log`'s extensions,** with the CHANGELOG and version. Proves behaviors 2 and 3.
   The overflowing capture: an event with many long extensions at 390px.

   **Checkpoint:** SHIP merges web-components. Once CI is green on the merge commit, it creates
   the tag `v0.5.0`, annotated "web-components v0.5.0", on a pack commit: the tree of
   `pnpm pack`'s package, whose one parent is the merge commit. It pushes that tag alone,
   dispatches the release workflow with the tag, and confirms the run succeeds.
4. **Mikoshi's pin:** web-components `#v0.5.0`, web-foundation unchanged at `#v0.5.1`. Done
   when the root's currency exits 0 and the check passes.
5. **The relay's `item` and `start` parameters,** with their docs. Proves behaviors 4 and 5.
6. **The relay measurement and `max_reads`,** with the docs' result. Proves behavior 6.
7. **The waterfall element,** shaped to graduate, with its unit tests.
8. **The signal-flow view:** the fixture SSE route, the header's `f`, the waterfall, pressure,
   and the Events dialog. Proves behaviors 7 and 8. Overflowing captures at 390px and 1280px:
   forty jobs in the select, a file name past 120 characters, many retries, and the Events
   dialog holding two hundred events.
9. **The item view's Stages.** Proves behavior 9. Overflowing captures at both widths: a long
   failure reason, a long note, and an attempt 3.
10. **The live tier's proof step.** Proves behavior 10.
11. **Docs:** the client's views table, keys, and screenshot pages, the web README's fixtures and
    live tier, and the capability map.

Slices 2, 3, 8, and 9 change a screen. Validate runs their overflowing captures and lists them in
Verify.

**Out of scope**

- The context activity log and the `context` scope, which go to `context-activity`.
- Torii's own time, which waits for `cross-service-tracing`.
- The depth and redeliveries of either work queue.
- A second Bunrei replica in Mikoshi's dev stack.
- The waterfall in web-components.
- A web-foundation release.
- Edits to the root's notes, which go to Pending edits.

**Door**

- One-way: web-components' `v0.5.0` tag.
- Two-way: the relay's parameters, `max_reads`, and the client's views.

**Release**

- web-components `v0.5.0`

## Progress

slices 11/11 committed · standards ✓ · spec ✓ · editor —
- checkpoint: web-components #13 merged (92d7656); v0.5.0 released on pack commit 7e62659.
- web-components standards review: e26bbd0 (consistency); a7a27d2 (components doc).
- Mikoshi standards review: 2e05225 (test races), d2e31e4, 0f90a03; spec gaps closed in b94fa9b.

## Decisions

- capstone: contracts (`chunks`, `protocol`, `events`) are designed in `.foundation` at capstone-data-intelligence; Bunrei and Mikoshi build against them, and a task that reads one opens its summary with "Waits on".
- capstone: Bunrei's `client` module is released by tag (`client/v0.1.0` at `api`); Mikoshi imports the published version, never a replace directive.
- signal boundary: a model's token stream travels as direct SSE inside the one request that asked for it; only committed outcomes become go-messaging events (one per committed turn or analysis, with lineage); live views read events, never streams. Rejected: token deltas on go-messaging (a JetStream ack per publish, an outbox row and transaction, retention, lost cancellation).
- SSE layering: the codec is go-core's `sse` package, and the HTTP writer is go-web-sdk's `EventStream`. Rejected: a Mikoshi-local relay package, tmaxmax/go-sse, r3labs/sse.
- evidence 15: `ingest` re-raises none of Bunrei's stage events; the event relay serves them
  (docs/events.md). Rejected: re-raising each stage event into Mikoshi's stream (an outbox row
  per `inference`).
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
- event-relay: rejected one endpoint per stream.
- event-relay: go-core's `event` owns the CloudEvents JSON format. Rejected: Mikoshi-local, sdk-go.
- upload-types: rejected migrating stored items typed `application/octet-stream`, and typing only
  uploads created as `application/octet-stream`.

- signal-flow: rejected Observable Plot, Chart.js, and ECharts for the waterfall; percentiles
  per layer; a queue-depth route; replaying from the oldest event; three regions on `/signals`;
  a timeline step per attempt; a structured progress count.
- context-activity: settles the activity log's design and the `context` scope.

## Pending edits

- coordinator · context/web-client.md (backlog summary at budget), web-shell's webappgen
  findings: with base `/`, `mountClient` emits the not-found and `Mount` branches and a dead
  `strings` import; `doc.go`'s layer list lacks `client.go`; the `# Written by webappgen` header
  breaks comments.md; the browser tier's `ENTRY` and `RENDER_BLOCKING` aren't tied to Go's; the
  client builds twice in the check, again in ci.yml. go-web-sdk-template and go-web-sdk ship older `scripts/currency.sh` (no
  Dockerfile scans or HOLDS); sqlate's and go-database's are current. web-app-sdk is the first
  JavaScript library to pin Go.
- coordinator · retro topics:
  - Settle cross-repository references: lint-references can't resolve
    capstone-data-intelligence's `context/chunks.md`, so migration headers link it by GitHub URL.
  - go-database's admin `Verify` checks statements only through a `Seeder`; Mikoshi's checks
    none, so its verify route checks none (startup checks them, docs/admin.md).
  - sqlate's postgres native forms don't flag full-text search (`@@`, `ts_rank_cd`, `*_tsquery`,
    `to_tsvector`).
  - sqlate doesn't classify PostgreSQL's shutdown errors (57P01, 57P03, EOF on connect) as
    `ErrConnectionFailed`, so Mikoshi's reads answer 500, not 503, during shutdown.
  - The chat's session create, save, unsave, and queue change state but emit no event, despite messaging.md's one-event rule.
  - `domain/chat/history.go` repeats `admin/database.StateReset`'s type as a string.
  - The scratch copy of the consumer's fnox.toml that stages a second variable's key belongs in
    the repository's `.agent/state/`, not a purged session `/tmp` scratchpad, until ai-hosting's
    `hosting key issue` names the variable it writes.
- coordinator · backlog:
  - A web-stack `currency.sh` upgrade mode.
  - A Mikoshi reset leaves bucket objects without blob rows, beyond the orphan reclaimer; an
    `OnReset` step could clear them.
  - A cap on one history call's scan (the live tier measured 2,475 entries in 46 ms).
  - An ingest retry route (fresh idempotency ID).
  - Each repeated "always allow" of the same call adds a rule, so a context can hold duplicates;
    nothing refuses or merges them.
  - A `start_subagent` rule keeps a deleted target's id in its values (no foreign key), and the
    Tool rules dialog shows the bare id; nothing removes it.
  - The browser test `web/test/browser/rules.test.ts:927` ("the body holds both frames") failed
    on rules-client's PR CI (run 46809393260); a flake to settle.
  - capstone-bunrei moves to go-messaging/nats v0.10.1 in its next image (on v0.10.0, its durables end on a
    recreated stream; idle follows lag ~30s on v0.10.0).
- coordinator · roadmap/mikoshi-web-graduation.toml: graduate the latency waterfall, `sl-context-path` (a line breaks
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
  drops the upload half, which scroll-regions' tests prove. narrow-layout's summary gains
  a risk: a context path that wraps at 390px still shifts the rows under it on arrival, its line
  holding one line's height while it is read.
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
- capstone-data-intelligence · dataset/dataset.json: OPORD v2's (`opord-26-03-v2.docx`)
  `contexts` names `share/operations-planning/exercise-quiet-harbor`, which `.showcase`
  `demo-load` can't resolve once the live move relocates it under `share`; name the moved path,
  or settle placement first.
- go-ai · next-minor list: `aitest.ChatReply` scripts tool calls; `ChatRequest` decodes `tools`
  and a tool message's `tool_call_id`. go-ai exports no JSON codec for `protocol.Item` (Mikoshi's
  is in `domain/chat/entities.go`), and `protocol.Usage` has no JSON tags.
- go-web-sdk · next-minor list: `EventSender` refuses sends once the stream's context ends, so
  Mikoshi writes its shutdown `error` with go-core's `sse.Encoder` after `Serve` returns; a
  final-event hook on `EventStream` would carry it.
- go-messaging · next-minor list: go-core v0.15.0, and postgres on v0.10.0; a changed
  `ack_wait` or `max_deliver` refuses startup; the outbox can't enqueue on a work queue.
- web-app-sdk · next-minor list: `Client.stream` drops a non-SSE 2xx body, such as a queued 202.
- sqlate · next-minor list: `sqltest.Recorder` gains a wait for its pending responses, which
  `domain/chat`'s tests poll.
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
- capstone-data-intelligence · dataset loader: docproc v0.14.0.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: `context-activity` after
  `agent-prompt`; signal-flow's `repos` and lanes; event-relay's `repos` and proof; upload-types'
  `repos` gains docproc.
- capstone-data-intelligence · context/events.md: evidence 15.
