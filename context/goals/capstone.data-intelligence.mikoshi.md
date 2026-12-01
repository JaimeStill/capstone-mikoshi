# goal · capstone.data-intelligence.mikoshi

- **State:** building
- **Task:** scroll-regions
- **Branch:** scroll-regions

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

## Task brief · capstone.data-intelligence.mikoshi · scroll-regions

**Problem**

web-foundation v0.5.0 and web-components v0.4.0 now provide scroll regions, the dialog column,
and `sl-drawer`'s `initial-focus`. Mikoshi still pins v0.4.0 and v0.3.0 and holds its page to the
viewport with its own rules: a 100dvh body, a scrolling `main`, sticky tabs with negative
margins, container-query heights in the session view, and fixed vh boxes. Its dialogs scroll with
their headers and actions inside them. Two of them open on a heading even though the person opens
them to choose or edit something. The context view keeps an upload section that is to become a
dialog. The tests still use 200% text. No layout test covers each view, and no test checks focus
across every dialog. Nothing checks comment width, and the dev loop runs two watchers.

The redirect at BRIEF found that a hidden element inside a scroll region is placed against the
page, and a region's scroll chains to the page: web-foundation's `.scroll-frame` is no
positioning reference and contains no scroll, and a `page-app` root can scroll.

**Behaviors**

1. The page never scrolls, in any view, at 1280px or at 390px with text at 100%. Nothing
   overflows its container at 390px. Mikoshi's own viewport and scroll rules are gone in favor of
   web-foundation v0.5.0's `page-app`, and each view's fixed rows sit in `.fixed-rows` around its
   `.scroll-frame` regions.
2. The Contexts side pane's tree scrolls in its own region, and the path and actions above it stay
   in view.
3. The context view's path, tabs, and heading stay fixed, and `sl-document-list` is its only
   region. A long list scrolls inside that region, and its summary, status line, and page controls
   stay in view. The view has no upload section and no activity placeholder.
4. The session view's agent row, status line, alert, and composer stay fixed, and
   `sl-chat-thread` is the region. The queued-message strip is a fixed row capped at a quarter of
   the view, and it scrolls on its own. docs/client.md names this as the exception to equal
   shares.
5. The chat sessions view keeps its composer fixed, and the sessions list is its region. The item
   view keeps its tabs fixed, and one region holds the item's name, metadata, viewer, and origin.
   The search, signals, and not-found views each have one region.
6. Each of the nine dialogs has a fixed header, a scrolling `.dialog-body`, and a fixed
   `.dialog-actions` row where it has actions. The nine are Help, Settings, New context, Rename,
   Move, Delete, Citations, Answers, and Upload. Move's and Upload's trees each scroll as a frame
   inside the body.
7. Each dialog opens on its first control that edits or chooses, through `autofocus` or the
   element's own focus on open, or else on its heading. Focus never opens on Close.
   - Help: the heading
   - Settings: the checked radio
   - New context and Rename: the Name field
   - Move: the tree's current row
   - Delete: the heading
   - Citations: the heading
   - Answers: the first unsaved answer's name field, or the heading when every answer is saved
   - Upload: the target tree's current row

   Below 48rem, the modal Contexts drawer opens on the side tree's current row through
   `initial-focus`.
8. An Upload button in the header opens the Upload dialog. Its target is the selected context,
   or the root when the selected context is a query context or couldn't be read. The person can
   change the target in the dialog. The dialog holds `sl-upload-dropzone` with the target's
   uploads and their status line. A query-context target is refused with today's reason. Uploads
   keep running after the dialog closes and resume as they do today. Each placed item appears in
   the target's list.
9. The browser tier has a layout test for each view at 390px and 1280px: the page doesn't scroll,
   and a long list scrolls inside its region with its toolbar in view. It also has a focus test
   over all nine dialogs and the modal drawer. No case or screenshot uses 200% text. Screenshots
   are taken at 390px and 1280px.
10. The root check runs `scripts/check/comments.sh`, copied unchanged from web-components. It
    fails on any comment line over 100 columns in tracked TS, JS, CSS, shell, or TOML files, and
    names the file and line. Existing long lines are rewrapped.
11. The dev loop no longer runs `vite build --watch`. Air builds the client before each `go build`
    and watches the client's sources. README.md and web/README.md describe this loop.
12. STANDARDS.md gains a Design section that points to web-elemental's `stable-layout`,
    `app-keys`, `dialog-focus`, `scroll-regions`, and `focused-workspaces` pages. docs/client.md's
    focus rule reads "first editing or choosing control, else heading".
13. In web-foundation v0.5.1, `.scroll-frame` and a `page-app` page's `main` are positioned, so
    an absolutely positioned descendant, such as a `.visually-hidden` heading, is placed and
    clipped inside the region, and the document stays the viewport's height.
14. Each of those regions sets `overscroll-behavior: contain`: scrolling past a region's end
    leaves its outer region and the page where they were.
15. A `page-app` page's root hides its overflow, so the window can't be scrolled.
16. Mikoshi pins web-foundation v0.5.1, and the session view's decisions section is labelled by
    its visually hidden "Decisions" heading again; the layout case at 390px, 1280px, and
    1700×1390 still passes.

**Test seams**

- The web client's browser tier (web/test/browser) against its fixture API, at 390px and 1280px.
- The root `mise run check`, including the new comments step.
- web-foundation's browser tier on `dist/`, a case per behavior 13–15, each failing without its
  rule.

**Slices**

1. **capstone-mikoshi current:**
   - Go and tools: age 1.4.0, marathon 0.26.0, aws-sdk-go-v2 v1.49.0 with its credentials and s3
     modules, and mise-action v5.5.0
   - Web: node 26.14.0, pnpm 12.25.1, globals 17.15.0, web-foundation v0.5.0, and web-components
     v0.4.0

   Done when both currency commands exit 0 and the check passes.
2. **Regions** (behaviors 1–5 and 9's layout half): remove Mikoshi's own viewport rules, add the
   layout test per view, and move the narrow case to 390px at text 100%.
3. **The Upload dialog** (behavior 8): the header button and the dialog. The context view keeps
   only its list.
4. **The dialog column and focus** (behaviors 6, 7, and 9's focus half), including the drawer's
   `initial-focus`.
5. **The comment-width step** (behavior 10).
6. **The dev loop** (behavior 11).
7. **Design standards** (behavior 12).
8. **web-foundation current:** marathon 0.26.0, chrome-headless-shell 158.0.8127.91, and
   mise-action v5.5.0.
9. **The regions fix** (behaviors 13–15), with its CHANGELOG entry under 0.5.1, Fixed.
10. **Checkpoint after SHIP tags web-foundation v0.5.1**, on `scroll-regions`: Mikoshi's pin
    moves and the heading returns (behavior 16).

**Out of scope**

- Search itself (search-client), and where the activity log goes (signal-flow).
- The narrow layout's one-view-at-a-time workspace (narrow-layout).
- Re-keying fnox's age recipients to post-quantum keys.
- Graduating `sl-answer-saves`' focus on open, and correcting the `dialog-focus` page's citation.
  Both go to the goal record's pending edits.
- web-components' and webappgen's pins, which move by their own currency.

**Door**

One-way for the web-foundation `v0.5.1` tag, which consumers outside these repositories install.
Everything else is two-way.

**Release**

- web-foundation `v0.5.1`

## Progress

slices 7/10 committed (+ redirect fix 38cfe0f) · standards — · spec — · editor —
- redirect, brief: in the running client a session view with a long thread and pending decisions scrolls the page past the panes (screenshot at ~1700px); fix and test it: fixed (38cfe0f), a hidden heading inside the thread's frame
- redirect, brief: fix web-foundation's regions in a v0.5.1 patch; PLAN rounds 3–4 added slices 8–10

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
- search-client: search is a `role="search"` field in the header between the title and the
  actions, bound to `/`; the tab row is Context and Chat. Rejected: a Search tab.
- search-client: results stay at `/contexts/{context}/search`, `q` and the facets in the URL
  query, scoped to that context's subtree. Rejected: a flat `/search?context=` route.
- search-client: hits show in `sl-search-results`, one match per hit and item, id
  `<text_sha256>/<item_id>`; facets are written in `sl-filter-editor`, extended with a time type
  and per-field operators and values. Rejected: a local hits element, a new facet element.
- signal-flow settles the activity log's design.

- web-regions: the narrow width is 390px at text 100% across the stack, Mikoshi included; the wide
  width stays 1280px. Rejected: 320px (at 100% or 200%), and any 200% text case.

- scroll-regions: the context view's only region is the items list; the global Upload dialog
  moved here from search-client, which keeps only search. Rejected: the upload section as fixed
  rows under the list until search-client.
- scroll-regions: web-foundation's scroll regions are positioned and contain their scroll, and a
  `page-app` root hides its overflow (v0.5.1). Rejected: the positioning fix alone.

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
  `sl-chat-thread` lacks an agent field, citations, and per-item actions; `sl-composer` binds no key and lacks `to`. `sl-answer-saves` focuses its first unsaved name
  field on open.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: scroll-regions' summary gains
  the global Upload dialog; search-client's loses it.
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
