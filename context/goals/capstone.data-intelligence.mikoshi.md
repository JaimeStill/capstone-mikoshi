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
15. [x] bound-analyses
16. [x] subagent-orchestration
17. [x] context-history
18. [x] ingest
19. [x] client-design
20. [x] items-client
21. [x] chat-client
22. [x] web-regions
23. [ ] scroll-regions
24. [ ] search-client
25. [ ] rules-client
26. [ ] relay-race
27. [ ] event-relay
28. [ ] signal-flow
29. [ ] chat-usage
30. [ ] narrow-layout
31. [ ] agent-prompt
32. [ ] pgvector-types
33. [ ] space-switch
34. [ ] standing-analyses
35. [ ] lineage
36. [ ] admin-overlay
37. [ ] image
38. [ ] foundation-notes

## Task brief · capstone.data-intelligence.mikoshi · web-regions

**Problem**

The web stack has no scroll regions. A `page-app` page grows past the viewport and the whole
document scrolls. A long dialog scrolls with its header and actions inside it. `sl-pagination`,
`sl-document-list`, and `sl-search-results` grow as tall as their content, so a host can't keep its
tools in view. Mikoshi works around all of this in its own layer, and scroll-regions needs the
libraries to do it instead. The narrow case tests 200% text instead of a sensible narrow layout.
Nothing checks comment width, or where every example dialog puts focus when it opens. The
service-app dev loop runs two watchers.

**Behaviors**

1. In web-foundation, a `page-app` page is exactly the viewport's height and never scrolls. Its
   header stays in place, and `main` is the region that scrolls. A `page-prose` page keeps the
   document's scroll and its current layout.
2. `.fixed-rows` is a flex column that fills main's height. Each child keeps its own height, and
   any `.scroll-frame` child takes the remaining height and scrolls inside it. Several frames share
   that height. A `.fixed-rows` also works nested inside a `.scroll-frame`.
3. A dialog holding a `.dialog-body` becomes a column: its `.dialog-header` stays fixed at the top,
   the `.dialog-body` scrolls, and the `.dialog-actions` row stays fixed at the foot. A `<form>`
   that wraps the body and the actions joins the column. A `.dialog-body` with `.scroll-frame`
   children doesn't scroll itself; it holds the frames, and each scrolls on its own. A dialog
   without these classes keeps today's layout.
4. In web-components, `sl-pagination`, `sl-document-list`, and `sl-search-results` fill a host
   whose height is held and scroll inside it. Their summary, status line, and pagination controls
   stay in view. When the host's height isn't held, each is as tall as its content.
5. web-components v0.4.0 pins web-foundation v0.5.0 and declares the peer `^0.5.0`.
6. In web-components, every example dialog opens on its first control that edits or chooses,
   through `autofocus`, or else on its heading. Focus never opens on Close.
7. web-components' check fails on any comment line in tracked TS, JS, CSS, shell, or TOML files
   that is longer than 100 columns, naming the file and line. `#MISE` lines are skipped.
8. In web-foundation and web-components, the narrow case is 390px at text 100%, and no element
   overflows its container there. The browser tests and screenshot widths use it; no case uses
   200% text.
9. webappgen's starter takes web-foundation v0.5.0 and web-components v0.4.0. Its Help and Settings
   dialogs adopt `.dialog-body` and `.dialog-actions`, and any view with fixed rows adopts
   `.fixed-rows`.
10. The service-app dev loop no longer runs `vite build --watch`. Air builds the client before each
    `go build` and watches the client's sources. The starter README describes this loop.

**Test seams**

- web-foundation's browser tests on `dist/`. Each removed declaration must still change a case.
- web-components' browser tests on `dist/`, plus the new comment-width step's own cases.
- webappgen's starter check (unit and browser) and the service-app config goldens, run through the
  integration tests on each kind.

**Slices**

1. **web-foundation current:** node 26.14.0, pnpm 12.25.1, globals 17.15.0.
2. **web-components current:** pnpm 12.25.1, globals 17.15.0.
3. **webappgen current:** node 26.14.0, pnpm 12.25.1, and the starter's globals 17.15.0 and
   web-components v0.3.0.
4. **The application page held to the viewport** (behaviors 1 and 8, web-foundation), with the
   narrow case moved to 390px at text 100%, screenshot widths included.
5. **`.fixed-rows`** (behavior 2), with cases for several frames sharing the height and for nesting
   inside a frame.
6. **The dialog column** (behavior 3), with cases where a form wraps the body and actions and where
   frames sit inside the body. The example pages show it.
7. **Inner scroll regions** (behavior 4), plus web-components' narrow case (behavior 8).
8. **The dialog-focus test** (behavior 6).
9. **The comment-width lint** (behavior 7). Existing comment lines over 100 columns are rewrapped.
10. **Checkpoint after SHIP tags web-foundation v0.5.0**, on `web-regions`: web-components' pin and
    peer move to v0.5.0 (behavior 5). The example dialogs adopt the column, and the tests and
    screenshots are retaken.
11. **The dev loop** (behavior 10).
12. **Checkpoint after SHIP tags web-components v0.4.0**, on `web-regions`: the starter takes both
    releases and adopts the dialog column and `.fixed-rows` (behavior 9). The starter's tests and
    the integration tests pass.

**Out of scope**

- The web-elemental `scroll-regions` page. The session runs a retro at closeout, after SHIP, to
  write it.
- Mikoshi's client: its regions, dialogs, layout tests, lint, and dev loop belong to
  scroll-regions.
- The pagination and composer rows as named fixes: neither overflows at 390px at text 100%. If the
  narrow case finds an overflow in BUILD, it gets fixed then.
- web-icons. Its web-foundation pin moves when its own currency reports it.
- Moving the comment-width lint into one shared home.
- The narrow layout (narrow-layout).

**Door**

One-way for the three tags, which consumers outside these repositories install. Everything else
is two-way.

**Release**

- web-foundation `v0.5.0`
- web-components `v0.4.0`
- webappgen `v0.4.0`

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
- store: currency is sqlate's shared script, verbatim.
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
- context-history: a follow across types is `event-relay`'s, in a later go-messaging minor.
  `History` has no start-time option; a reader filters on each event's `time`.
- context-history: the scope is the subtree and the covered items as they stand at the call;
  `interaction.decided` resolves through `chat_session`. A deletion is in scope when an in-order
  replay of the created, moved, added, removed, and deleted events after the latest reset shows
  its id entering. A context the retained stream never placed is out of scope (a miss), as is an
  item only a query filter selected.
- context-history: one call's scan has no cap.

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
- chat-client: rejected a session view of sections in one scrolling column; its other tools open
  on demand.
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
- scroll-regions: content that scrolls sits in its own region, from web-foundation v0.5.0 and
  web-components v0.4.0, so adjacent tools stay in view; all eight of Mikoshi's dialogs take the
  dialog column. Rejected: dialog-only regions; an opt-in v0.4.1.
- search-client: search is a `role="search"` field in the header between the title and the
  actions, bound to `/`; the tab row is Context and Chat. Rejected: a Search tab.
- search-client: results stay at `/contexts/{context}/search`, `q` and the facets in the URL
  query, scoped to that context's subtree. Rejected: a flat `/search?context=` route.
- search-client: hits show in `sl-search-results`, one match per hit and item, id
  `<text_sha256>/<item_id>`; facets are written in `sl-filter-editor`, extended with a time type
  and per-field operators and values. Rejected: a local hits element, a new facet element.
- web-regions owns the web stack's releases (web-foundation v0.5.0, web-components v0.4.0,
  webappgen). Rejected: a separate web-stack goal; library checkpoints inside scroll-regions.
- search-client carries the global Upload dialog; signal-flow settles the activity log's design.

- web-regions: the narrow width is 390px at text 100% across the stack, Mikoshi included; the wide
  width stays 1280px. Rejected: 320px (at 100% or 200%), and any 200% text case.
- web-regions: consumers copy web-components' comment-width check step,
  `scripts/check/comments.sh`.
- web-regions: a retro at web-regions' closeout writes the web-elemental `scroll-regions` page.
  Rejected: `architecture` among the task's repositories, and a pending edit applied at sync.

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
  - web-components' STANDARDS.md counts a sheet's classes as exports that each carry a comment,
    but no class in its shadow-root sheets carries one, a gap older than web-regions.
- coordinator · backlog:
  - A Mikoshi reset leaves bucket objects without blob rows, beyond the orphan reclaimer; an
    `OnReset` step could clear them.
  - A cap on one history call's scan (the live tier measured 2,475 entries in 46 ms).
  - An ingest retry route (fresh idempotency ID).
- coordinator · roadmap/mikoshi-web-graduation.toml: graduate `sl-context-path`,
  `sl-filter-editor`, `sl-analysis-origin` and `sl-citations` (with `origin-fields.ts`),
  `sl-call-decisions` (with `pending-calls.ts`), `sl-answer-saves` (with `plain-text.ts`), and
  the notices and session stream services, upload queue, and stored flag (web-app-sdk). Gaps:
  `sl-upload-dropzone` lacks a waiting state and a non-failed message; `DocumentItem` lacks a note
  (placement rides `content_type`); web-app-sdk's upload `Result` hides the completion status;
  `sl-chat-thread` lacks an agent field, citations, and per-item actions; `sl-composer` binds no key and lacks `to`.
- coordinator · docs/data-intelligence.md, "The presentation": `.showcase` `acceptance` owns the
  scripted recovery; `.mikoshi` `admin-overlay` covers Bunrei's pending prompt-tuning backlog
  edit, which Bunrei's sync drops.
- architecture · standards/go-elemental/principles/construction-and-execution.md: state the
  exception for an interface that must stay standard-library-only (go-web-sdk's
  `upload.Store.Create` takes six positional inputs after ctx: a struct would make
  implementers import go-web-sdk).
- architecture · standards/web-elemental/principles/dialog-focus.md, "Where it is expressed":
  `sl-drawer` opens on the child its `initial-focus` names, else its heading (web-components
  v0.4.0); web-regions' closeout retro may apply it.
- architecture · principles/rolling-currency.md: cover a specification revision a library
  implements (pinned in its source, read from its registry such as datatracker), naming go-web-sdk's `DraftRevision` and web-app-sdk's `DRAFT_REVISION`.
- capstone-data-intelligence · context/events.md, on `event-relay`'s branch: "The browser's
  transport" says the relay also serves Bunrei's job subjects for Mikoshi's jobs.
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
- go-messaging · next-minor list: a changed `ack_wait` or `max_deliver` refuses startup
  ("consumer already exists"); the outbox can't enqueue on a work queue, so `ingest` enqueues
  inside its transaction before commit.
- web-app-sdk · next-minor list: `Client.stream` drops a non-SSE 2xx body, such as a queued 202.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml (the closeout retro may apply):
  web-regions drops the pagination and composer fixes and "Writes … `scroll-regions` page", and
  reads air building the client and webappgen `v0.4.0`; scroll-regions and narrow-layout read
  390px at text 100% in place of 320px, narrow-layout's `review-widths` page arriving by retro.
- coordinator · roadmap/shared-secrets-lint.toml: the comment-width lint (web-components, then
  capstone-mikoshi) as another lint for the shared home.
