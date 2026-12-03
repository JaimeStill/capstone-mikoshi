# goal · capstone.data-intelligence.mikoshi

- **State:** brief ready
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

The client showed no event: `/signals` and an item's stages were placeholders, a live read replayed
30 days, no read narrowed to one item, and the relay's latency was unmeasured. Redirect 2 adds
three gaps:
- A follow gives up on a long job, since each Mikoshi restart spends one of its `max_deliver`
  deliveries. ar-25-50.pdf ended failed one second before Bunrei completed it.
- A failed ingest can't be retried.
- The client can't delete an item.

**Behaviors**

Built (behaviors 1–10):

1. web-components: `sl-stage-timeline` stages take `startedAt` (a duration or a ticking elapsed
   time, one timer, nothing moving), `attempt`, and `note`.
2. web-components: `LogEvent` takes `extensions`, each shown as a labelled line and cut with an
   ellipsis.
3. web-components' CHANGELOG and `package.json` give 0.5.0.
4. `GET /api/events` takes `item=<id>`: the item's events, its content's events, and its jobs'
   Bunrei events. A bad id is refused before the stream opens.
5. `GET /api/events` takes `start=end`, which a `Last-Event-ID` overrides.
6. A gated measurement records the relay's p50, p95, and p99 at 1–128 reads, and sets
   `events.max_reads`.
7. The header gains Signals, bound to `f`. Help lists seven keys.
8. `/signals` shows one job's seven-lane latency waterfall, a pressure row, and an Events dialog:
   - jobs are named by their file through `GET /api/items?sha256=`;
   - the Events log scrolls, lists oldest first, and leads each subject with its file;
   - the relay lane's p50 and p95 cover only the chosen job.
9. An item view's Stages disclosure shows Uploaded, Queued, Processing (attempt and replica),
   Batches committed, and Ingested or Failed.
10. The live tier kills Bunrei mid-job and sees attempt 2 in Stages and `/signals`.

New:

11. **Follow handoff.**
    - A follow job carries `from`, the cursor it started at.
    - A follow dead-lettered with no handler error, whose record's cursor moved past `from`, is
      enqueued again as `<job>@<cursor>` and resumes from the cursor.
    - Any other dead letter ends the ingest `failed`, as today.
12. **Retry route.** `POST /api/items/{id}/ingest/retry` accepts an ingest that is `failed`,
    `cancelled`, or `incomplete`. In one transaction it:
    - holds the blob;
    - resets the record to `pending`;
    - increments its `retries`;
    - emits `mikoshi.content.ingest.retried` (subject the SHA-256, data
      `{"sha256", "profile", "state", "retries"}`).

    It answers 202, 409 for any other state, 404 for an unknown item, and 400 for a malformed id.
13. **Retry submission.** The ingest consumer takes `retried` as well as `item.created`.
    - When Bunrei's job is queued, running, or completed on an unchanged stream, it follows the job
      again from the cursor.
    - Otherwise it resubmits under `mikoshi/<profile>/<sha256>/<n>`, or as a new upload for large
      content, resetting the cursor and the stream.
    - Committed rows stay.
14. **Retry in the item view.**
    - The Ingest field follows the event read.
    - An ended ingest other than `completed` shows Retry in the Ingest row, with no confirm and no
      key.
    - A refusal shows its problem.
    - Stages restart at the latest `retried`, and Batches committed counts from it.
15. **Delete in the item view.**
    - A trash glyph ends the heading row and opens `item-delete`, which opens on its heading.
    - The dialog asks "Delete <name>?", names the count of contexts that lose the item, and offers
      a red Delete.
    - Delete navigates to the context view; a refusal shows in the dialog.
    - No key. An ingest in flight runs on.

**Test seams**

- web-components' browser tier: the timeline and the log.
- Mikoshi's integration tier:
  - the `item` and `start` reads, and the gated measurement;
  - handoff with and without progress;
  - the retry route's states;
  - following a completed job again, and resubmitting a failed one under `/1`, over the fake
    Bunrei.
- Mikoshi's browser tier over the fixture SSE route: the key, the waterfall, pressure, Events,
  Stages, Retry, and Delete. Unit tests cover the waterfall and the stages' restart.
- Proof: the live tier against the dev stack.

**Slices**

Slices 1–11 are committed:
1. web-components upgrade.
2. The timeline.
3. The log, released as v0.5.0.
4. Mikoshi's pin.
5. The relay's `item` and `start`.
6. The measurement and `max_reads`.
7. The waterfall element.
8. The signal-flow view.
9. Stages.
10. The live tier.
11. Docs.

New:

12. **Follow handoff:** `from` and the handoff in the exhausted worker. Proves behavior 11.
13. **The retry route and event:** the `retries` migration and the route. Proves behavior 12.
14. **The retry submission:** following again or resubmitting, and the ID counter. Proves
    behavior 13.
15. **Retry in the item view.** Proves behavior 14. Overflowing captures at 390px and 1280px: a long
    name with Retry, and a retried ingest at attempt 3 with a long reason.
16. **Delete in the item view.** Proves behavior 15. Overflowing captures at both widths: a name
    past 120 characters in the heading and the dialog, and an item in many contexts.
17. **Live tier and docs:**
    - live steps that delete an item and retry an ingest;
    - the ingest and items docs: handoff, retry, IDs, and the event;
    - the client's views and screenshots;
    - the capability map.

Slices 2, 3, 8, 9, 15, and 16 change a screen. Validate runs their overflowing captures and lists
them in Verify.

**Out of scope**

- The context activity log and the `context` scope, which go to `context-activity`.
- Torii's own time.
- Queue depths.
- A second Bunrei replica.
- The waterfall in web-components, and a web-foundation release.
- Delete in the context's item list, which needs row actions in web-components.
- go-messaging changes.
- Cancelling a job when its content's last item is deleted.
- Edits to the root's notes, which go to Pending edits.

**Door**

- One-way:
  - web-components' `v0.5.0` tag, released;
  - the `retries` migration, a schema change other migrations follow;
  - the `retried` event type, public API;
  - the retry ID scheme, which Bunrei keeps for 30 days.
- Two-way: the relay's parameters, `max_reads`, the handoff, and the client's views.

**Release**

- web-components `v0.5.0` (released)

## Progress

slices 17/17 committed · standards ✓ · spec ✓ · editor ✓
- redirect, brief 1: `/signals` is hard to tie to a file (ids tell nothing), as is the Events
  log, and the Events log can't scroll; Stages solid. Treated as gaps in behavior 8.
  Closed in c971b4a, 46e1b2e: jobs named by file via `GET /api/items?sha256=`; the log scrolls.
- redirect, brief 2: add to this task the ingest follow's fix (ar-25-50 failed by the follow 1 s
  before Bunrei completed), an ingest retry, and deleting items in the client. Round 3 settled
  (1–16 ok); behaviors 11–15, slices 12–17.
- slices 1–11: web-components #13 merged (92d7656), v0.5.0 released on pack commit 7e62659;
  standards e26bbd0, a7a27d2 (web-components), 2e05225, d2e31e4, 0f90a03 (Mikoshi); spec gaps
  closed in b94fa9b; editor 7d98c2c.
- slices 12–14, Mikoshi: 90779b4 (handoff), f742ecf (retry route, migration 0039), 931343c
  (follow again or resubmit).
- slices 15–17, client and docs: bc28482 (Retry), 529216d (item delete), 1e80dff (live delete and
  cancel-then-retry steps; docs). Live 9/9.
- redirect 2 reviews: standards 4c9b416 (the 409's `state` member), 59c1983 (claim guard;
  dead letters claimed under `ingest-exhausted`), a3eb6e3 (capability map), 2cbfea8 (stale-follow
  test); spec 2e17a0f (Ingest field `running` on a running job's events; a jobless
  `ingest.ended` omits `job`), 5dbb2e6, 779c0c2 (test fixes).
- decided without the architect: a second durable, `ingest-retry`; the follow ID
  `<job>@<cursor>/<retries>`, past the queue's dedupe window; a follow claims an event only while
  it is its record's current follow, and a dead letter is claimed once; a completed job is
  followed again only while an event past the cursor remains; the retry 409's `state` member;
  `cc_ingest_job` lets a jobless record be `pending`; item delete replaces the history entry.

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
  a timeline step per attempt; a structured batch count on the timeline.
- signal-flow: the follow handoff ([Ingest](../../docs/ingest.md#following-a-job)) rejected
  go-messaging not counting a draining worker's delivery (needs an attempt header and a release),
  and raising `max_deliver` (refuses startup; leaves the cause).
- signal-flow: the retry ([Ingest](../../docs/ingest.md#retry)) rejected a content-addressed
  route; always resubmitting (two jobs); a random submission ID (a rolled-back submission queues a
  second job); deleting batches first.
- signal-flow: retries reach `Service.Resubmit` through a second durable, `ingest-retry`, since
  go-messaging's `CreateConsumer` refuses an existing durable whose filter changed, so widening
  `ingest`'s filter would refuse startup on an existing stack.
- signal-flow: rejected a Retry confirm, keys for Retry and item Delete, delete in the item list
  (no row actions in `sl-document-list`), and cancelling a job when its last item is deleted.

## Pending edits

- coordinator:
  - context/web-client.md (backlog summary at budget), web-shell's webappgen findings: with base
    `/`, `mountClient` emits the not-found and `Mount` branches and a dead `strings` import;
    `doc.go`'s layer list lacks `client.go`; the `# Written by webappgen` header breaks
    comments.md; the browser tier's `ENTRY` and `RENDER_BLOCKING` aren't tied to Go's; the client
    builds twice in the check, again in ci.yml. go-web-sdk-template and go-web-sdk ship an older
    `scripts/currency.sh` (no Dockerfile scans or HOLDS). web-app-sdk is the first JavaScript
    library to pin Go.
  - context/agent-layout.md, Defects: the go-storage/go-messaging line contrasts with the group
    names once release-and-ci.md changes.
  - docs/data-intelligence.md, "The presentation": `.showcase` `acceptance` owns the scripted
    recovery; `.mikoshi` `admin-overlay` covers Bunrei's pending prompt-tuning backlog edit, which
    Bunrei's sync drops.
  - Retro topics:
    - Cross-repository references: lint-references can't resolve capstone-data-intelligence's
      `context/chunks.md`, so migration headers link it by GitHub URL.
    - go-database's admin `Verify` checks statements only through a `Seeder`, so Mikoshi's verify
      route checks none (startup does, docs/admin.md).
    - sqlate's postgres native forms don't flag full-text search (`@@`, `ts_rank_cd`,
      `*_tsquery`, `to_tsvector`).
    - sqlate doesn't classify PostgreSQL's shutdown errors (57P01, 57P03, EOF on connect) as
      `ErrConnectionFailed`, so Mikoshi's reads answer 500, not 503, during shutdown.
    - The chat's session create, save, unsave, and queue emit no event, despite messaging.md's
      one-event rule.
    - `domain/chat/history.go` repeats `admin/database.StateReset`'s type as a string.
    - The scratch fnox.toml that stages a second variable's key belongs in `.agent/state/`, not a
      session scratchpad, until ai-hosting's `hosting key issue` names the variable it writes.
  - Backlog:
    - A web-stack `currency.sh` upgrade mode.
    - An `OnReset` step clearing the bucket objects a Mikoshi reset leaves without blob rows,
      which the orphan reclaimer misses.
    - A cap on one history call's scan (the live tier measured 2,475 entries in 46 ms).
    - Tool rules: a repeated "always allow" of one call adds a duplicate, and a `start_subagent`
      rule keeps a deleted target's id, which the dialog shows bare.
    - The flake `web/test/browser/rules.test.ts:927` ("the body holds both frames"; rules-client's
      PR CI run 46809393260).
    - capstone-bunrei's next image takes go-messaging/nats v0.10.1: on v0.10.0 its durables end
      on a recreated stream, and idle follows lag ~30s.
    - Mikoshi: an item view's Stages show no message when the events read fails; `/signals`'
      Job select hides a start time behind a long file name.
    - The integration tier covers no follow-again of a queued job, no resubmit after a stream
      change, no resubmit of an incomplete record, and no large-content resubmit.
  - roadmap/mikoshi-web-graduation.toml:
    - Into web-components: `sl-waterfall` (with `waterfall-axis.ts`), `sl-context-path` (a line
      breaks it only after a `/`, a hyphen and its next letter sharing a `nowrap` span),
      `sl-tool-rules` (with `rule-lists.ts`), `sl-filter-editor` (with search-client's
      `optional`, `unique`, time type and `local-time.ts`, per-field operators, and value lists),
      `sl-analysis-origin` and `sl-citations` (with `origin-fields.ts`), `sl-call-decisions`
      (with `pending-calls.ts`), and `sl-answer-saves` (with `plain-text.ts`).
    - Into web-app-sdk: `EventFeed`, the notices and session stream services, the upload queue,
      and the stored flag.
    - Gaps: `sl-upload-dropzone` lacks a waiting state and a non-failed message; `DocumentItem`
      lacks a note (placement rides `content_type`); web-app-sdk's upload `Result` hides the
      completion status; `sl-chat-thread` lacks an agent field, citations, and per-item actions;
      `sl-composer` binds no key and lacks `to`; `sl-answer-saves` focuses its first unsaved name
      on open; `SearchMatch` lacks a source kind and a score; `sl-search-results` marks the query
      as one phrase, not each word; `waterfall-axis.ts` writes zero as "0s" ("p50 0s").
  - roadmap/capstone.data-intelligence.mikoshi.toml:
    - scroll-regions' summary gains the global Upload dialog; search-client's loses it, says
      "filters" for "facets", and its proof drops the upload half.
    - narrow-layout's summary gains a risk: a context path that wraps at 390px shifts the rows
      under it on arrival, its line one line high while read.
    - bunrei-dev's summary names consumer `mikoshi-bunrei`, secret `BUNREI_GATEWAY_TOKEN`,
      `stack:reset`, `ingest:live`, `dataset`, and `dataset:live`; proof "After `stack:up`, …".
    - `order` gains `context-activity` after `agent-prompt`, taking signal-flow's context
      activity log, the log's design, and the relay's `context` scope.
    - signal-flow: `repos = ["web-components", "capstone-mikoshi"]`; its summary names its seven
      lanes (upload, queue, docproc, docinfer, model calls, batch commit, relay to browser), the
      handoff, retry, and item delete.
    - event-relay: `repos = ["go-core", "go-messaging", "capstone-mikoshi"]`; proof from its brief
      (this record at `87dbaf8`).
    - upload-types' `repos` gains docproc.
- architecture:
  - standards/web-elemental/principles/dialog-focus.md: re-cite Mikoshi at scroll-regions' merge
    (Move and Answers opened on headings at `47edd2f`).
  - standards/go-elemental/principles/construction-and-execution.md: the exception for an
    interface that must stay standard-library-only (go-web-sdk's `upload.Store.Create` takes six
    positional inputs after ctx, as a struct would make implementers import go-web-sdk).
  - principles/rolling-currency.md: a specification revision a library implements (pinned in its
    source, read from its registry such as datatracker), naming go-web-sdk's `DraftRevision` and
    web-app-sdk's `DRAFT_REVISION`.
  - standards/go-elemental/principles/release-and-ci.md: `stack:up/down/reset` as the group for a
    stack of several services, beside the `db:` example.
- capstone-data-intelligence:
  - context/events.md, "The browser's transport": replace "`signal-flow` measures its extra hop"
    with Mikoshi's docs/events.md, "The relay's latency" (p50, p95, and p99 at 1–128 reads;
    `max_reads` 128).
  - context/stack.md: the host-run Mikoshi recipe adds
    `MIKOSHI_BUNREI_NATS_URL=nats://127.0.0.1:4226`; drop "the overlay already reads Bunrei's job
    stream on 4226" and "when `MIKOSHI_BUNREI_BASE_URL` is unset, ingest is off".
  - mise.toml: `ingest:live`'s description names `MIKOSHI_BUNREI_NATS_URL` beside
    `MIKOSHI_BUNREI_BASE_URL`.
  - dataset/dataset.json: OPORD v2's `contexts` names
    `share/operations-planning/exercise-quiet-harbor`, which `.showcase` `demo-load` can't resolve
    after the live move to `share`; name the moved path, or settle placement first.
  - dataset loader: docproc v0.14.0.
  - showcase goal record: `demo-load`'s item load and reset stay on `MIKOSHI_URL`, tied to no
    stack port, as Mikoshi's dev stack runs them against `serve`.
- next-minor lists:
  - go-ai: `aitest.ChatReply` scripts tool calls; `ChatRequest` decodes `tools` and a tool
    message's `tool_call_id`; a `protocol.Item` JSON codec (Mikoshi's: `domain/chat/entities.go`);
    `protocol.Usage` JSON tags.
  - go-web-sdk: a final-event hook on `EventStream`, since `EventSender` refuses sends once the
    stream's context ends (Mikoshi writes its shutdown `error` with `sse.Encoder` after `Serve`).
  - go-messaging: go-core v0.15.0, and postgres on v0.10.0; a changed `ack_wait` or
    `max_deliver` refuses startup; the outbox can't enqueue on a work queue.
  - web-app-sdk: `Client.stream` drops a non-SSE 2xx body, such as a queued 202.
  - sqlate: `sqltest.Recorder` gains a wait for its pending responses, which `domain/chat`'s
    tests poll.
  - ai-hosting: `hosting key issue` takes the variable name it writes.
