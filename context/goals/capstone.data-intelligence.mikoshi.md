# goal · capstone.data-intelligence.mikoshi

- **State:** building
- **Task:** chat-client
- **Branch:** chat-client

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
21. [ ] chat-client
22. [ ] rules-client
23. [ ] event-relay
24. [ ] signal-flow
25. [ ] agent-prompt
26. [ ] pgvector-types
27. [ ] space-switch
28. [ ] standing-analyses
29. [ ] lineage
30. [ ] admin-overlay
31. [ ] image
32. [ ] foundation-notes

## Task brief · capstone.data-intelligence.mikoshi · chat-client

**Problem**

Mikoshi's chat runs in the browser, but the session view crowds its tools into one scrolling
column. The live review found more: the thread's box neither fills the pane nor keeps its border,
it stops following an answer, a sub-agent's result reads as the person's message after a reload,
and focus and selection marks are clipped or one-sided. The chat view should be only the chat,
sized to the pane, its tools on demand, and the agent able to save an analysis itself.

**Behaviors**

1. The session read gives each turn its `citations`, as `turn_committed` resolves them, empty
   when it cites nothing.
2. A child read returns a sub-agent's transcript, turns and citations, under its parent session;
   404 for an id that isn't the session's child, or a parent of another context.
3. The main agent's `save_analysis` tool saves Markdown `content` under `name` as an analysis in
   the session's context, its origin a saved answer's, and outputs the item's id. It defaults to
   allow; rules can make it ask or deny. Sub-agents don't get it.
4. Unsaving a session sets its last activity to now.
5. The session read gives each sub-agent result the service delivered as a `subagent_result`
   item (subagent_id, target, name, status, item_id, and content or error), recognised by its id
   naming one of the session's children, so stored sessions read so too. A redirected message
   reads as the person's text, naming the sub-agent it was sent to.
6. The sessions view lists the context's sessions a page at a time, newest first, saved ones
   marked; its composer creates a session, opens it, and streams the answer there.
7. The session view fills the main pane with no heading: a toolbar (agent select at the start,
   actions at the end), the thread taking the remaining height as the view's only scroll, its
   border whole from the first message on, then a one-line status bar (the answer's state at its
   start, its end reserved for context usage), then the composer. Under the thread is only the
   status bar and token spacing. At 390px with 200% text nothing scrolls sideways.
8. The thread shows the person's messages as Markdown with their line breaks kept, the answer as
   Markdown, each tool call and output as verbose items, and each sub-agent result as a collapsed
   line, "Sub-agent <name> · <status>", its analysis linked and its content inside, live (from
   `subagent_finished`) and after a reload. A streaming answer grows in place until `done`;
   `error` shows its message; navigating away and back finds it still streaming.
9. Sending brings the thread to its end. An arriving answer is followed while the reader is at the
   end; a reader who scrolled up keeps their place.
10. Enter sends and Shift+Enter adds a newline, neither during IME composition. While an answer
    streams, the control is Stop, Enter queues, Ctrl+Enter (⌘+Enter) interrupts, as the
    placeholder says; Stop and Escape (no dialog open) cancel, keeping what was committed.
11. Queued messages (202, the read's, a cancelled answer's) show in a strip above the input
    until `message_started` takes them.
12. Each `[hN]` links to its first occurrence; the Citations dialog lists every handle's
    occurrences and the lineage placeholder.
13. Calls waiting on a decision show at the end of their agent's thread, inside its scroll:
    tool, arguments, approve or deny (a note, "always allow"). Choices in any thread go into one
    draft, which Send decisions sends once every call is chosen, counting and linking to the agent
    still waiting until then. A sub-agent's paused calls show as waiting while the answer
    streams; a refusal keeps the choices.
14. Page notices are announced once each, politely, and listed as links from the header's
    counting Notices button. A session's waiting calls have a notice naming each tool and its
    agent and quoting the session's first message, cleared once decided.
15. The agent select lists the main agent and each sub-agent (target, status, a decision
    waiting), live, keeps the one shown in the URL, and sends to it (`to`); a sub-agent's analysis
    links from the toolbar, and an ended one's input is disabled with a note.
16. The Answers dialog previews the main agent's committed answers, each saving as a named
    analysis, then linked. The save toggle saves and unsaves the session, its hint saying what
    unsaved means. Settings opens on its checked colour.
17. The docked side pane meets the screen's edge, the header, and the main pane with no gutter or
    frame, and `t` toggles it in place of `c`; Help lists `t`.
18. The accent is each palette's cyan. The context tree's selected row has an accent-tinted
    background and strong text, with no edge mark. A focused composer's outline is never clipped.
19. `sl-chat-thread` keeps a Markdown table's words whole, scrolling a wide one sideways; gains a
    slot after its items, inside its frame and followed; and renders behavior 8's person's
    Markdown and sub-agent result line. `sl-drawer` gains a frameless docked mode whose heading
    stays for assistive technology.
20. In the browser tier, a streamed answer cites items in the selected context. In the live tier,
    the walk sends a message, streams the answer to its end, saves it from Answers, and opens the
    analysis's origin.

**Test seams**
- The chat's HTTP API, through the domain's handler and integration tests.
- web-components' unit and browser tiers.
- The client against the browser tier's fixture API; the live tier against a running Mikoshi.

**Slices**

Committed: 1–19 (the first brief's reads, views, and live walk; web-components current with its
table and drawer fixes; `save_analysis`; the unsave clock; the pane-filling view, toolbar tools,
decisions and notices, agent select, side pane, and live walk).

20. **web-components thread additions.** Behavior 19's slot, sub-agent result item, and the
    person's Markdown, with tests, examples, docs, and the v0.3.0 changelog; tagged at SHIP.
21. **`subagent_result` in the read.** Behavior 5, with docs and integration tests.
22. **The look.** Behavior 18 on v0.2.0: the accent, the tree's selection, the unclipped focus
    outline.
23. **The status bar and the notice.** Behavior 7's status bar and 14's wording, on v0.2.0.
24. **Checkpoint after SHIP tags web-components v0.3.0**, on `chat-client`: the pin moves to
    v0.3.0; the side pane takes the frameless docked mode; the decisions move into the thread's
    slot, the view's own scroll wrapper and racy follower dropped for the thread's, tested with a
    streamed answer (behaviors 7, 9, 13); the sub-agent result line live and after a reload, and
    the person's Markdown (behavior 8); Settings' heading loses `autofocus` (behavior 16).
25. **The live walk and captures**, retaken on v0.3.0, with the client docs; the check passes
    before Mikoshi publishes.

**Out of scope**

- Search, its header field, facets, and `/` (`search-client`); the global Upload dialog and the
  event log (`search-client`, `signal-flow`); the tool-rules dialog (`rules-client`); lineage.
- Context-window usage (`chat-usage`); the narrow layout (`narrow-layout`); the workspace layout
  standard (retro).
- Scroll regions and dialog focus (`scroll-regions`); changes to web-app-sdk or web-foundation; resuming an ended sub-agent from a message; cancelling
  another page's answer; deciding a sub-agent's call mid-answer.

**Door**

One-way for the web-components v0.3.0 tag, which outside consumers install. Everything else is
two-way: Mikoshi's API changes ship with the embedded client, their only reader.

**Release**

- web-components `v0.3.0`.

## Progress

slices 25/25 committed (24–25 after the tag; 10–11, 20 in web-components) · standards done (de9ccd3; d8408bd, c52e91b)
  · spec: two gaps (notice agents, ended note), closed 011c804 · editor done
- brief 2 shown, not yet accepted: the architect reviews the live app first. Notes so far: a
  narrow-layout strategy (one workspace, tools in one consolidated place, mobile-app feel); and
  capture this session's emerging standard (a workspace focuses one interactive feature, its tools
  on demand) — a retro or STANDARDS.md/architecture page.
- redirect, brief 2 (live review): the thread box should fill the space from the start and keep
  its top border when it scrolls; the thread always follows new messages; a sub-agent's result
  shows as a User message after a reload; no curved one-sided selection marks; an accent other
  than pink; markdown in the person's messages. Back to PLAN on this branch.
- redirect, brief 3: the thread's scrollbar stops short of its gutter; a dialog's collection
  scrolls under a fixed header (fix in web-foundation, a checkpoint release; a universal rule);
  a dialog opening on controls focuses its first control, an informational one its heading.
  Back to PLAN.
- brief 4 accepted. SHIP: web-components #9 merged (7abb4d8), v0.3.0 tagged and released; slices
  24–25 next on `chat-client`, captures to the architect before Mikoshi publishes.
- slice 24 also deletes panes.test.ts's `"frameless" in drawer` skip guard and the "v0.2.0 ignores
  it" wording in the test header and web/README.md.
- redirect, brief: the chat view is only the chat — [agent select] … [actions] / thread sized to
  the space / full-width input + send; save session on demand; save-as-analysis as an agent tool;
  the answer renders wrong; Enter sends, Shift+Enter newlines. Rounds 3–5 → brief revised
  (slices 10–20, web-components v0.3.0); screenshots with the next session brief.
- mid-build, architect: plan with search-client a global Upload dialog (defaulting to the
  selected context, or root; target set in the dialog) and the event log's design (pending edit).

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

- items-client: the client's new elements are lit elements named with the `sl-` prefix they keep
  in web-components. Rejected: plain `HTMLElement`s (they wouldn't graduate unchanged).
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
- scroll-regions: content that scrolls sits in its own region so adjacent tools stay in view;
  web-foundation v0.5.0 holds `page-app` to the viewport (`page-prose` keeps document scroll), adds
  a fixed-rows view class, and gives dialogs header / scrolling body / fixed actions (all eight in
  Mikoshi); web-components v0.4.0 regions `sl-pagination`, `sl-document-list`,
  `sl-search-results`. Rejected: dialog-only regions; an opt-in v0.4.1.
- scroll-regions: a dialog opens on its first editing or choosing control by `autofocus`, else its
  heading. Rejected: a focus script; Close last in DOM order.
- search-client: search is a `role="search"` field in the header between the title and the
  actions, bound to `/`; the tab row is Context and Chat. Rejected: a Search tab.
- search-client: results stay at `/contexts/{context}/search`, `q` and the facets in the URL
  query, scoped to that context's subtree. Rejected: a flat `/search?context=` route.
- search-client: hits show in `sl-search-results`, one match per hit and item, id
  `<text_sha256>/<item_id>`; facets are written in `sl-filter-editor`, extended with a time type
  and per-field operators and values. Rejected: a local hits element, a new facet element.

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
  - lint-references skips `See ../docs/...` references under `web/` (it finds no `docs/`), so
    stale ones pass.
  - `TestChat_AMessageToARunningSubAgent…IsRedirected` (integration/bound_test.go) flaked once: a
    relay queued before the sub-agent's first input read joins that call, a race predating
    `chat-client`.
  - A workspace focuses one interactive feature, its tools on demand: a web-elemental principle
    page, pointed to from consumers' STANDARDS.md.
- coordinator · backlog:
  - A Mikoshi reset leaves bucket objects without blob rows, beyond the orphan reclaimer; an
    `OnReset` step could clear them.
  - A cap on one history call's scan (the live tier measured 2,475 entries in 46 ms).
  - An ingest retry route (fresh idempotency ID).
  - At 390px with 200% text the page scrolls vertically beside the main pane, though app.css
    says it never does (may predate `chat-client`).
  - At the capstone's end, promote `--cyan` to web-foundation's default accent if it reads well.
  - Accent-hued small text fails 4.5:1 in catppuccin, everforest, and zen light.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml:
  - `sse-codec`: the summary ends "Released as go-core v0.14.0." in place of "which carries its
    unreleased main" (v0.13.0 shipped it).
  - `context-events`: repos gain `go-messaging`; the summary reads go-messaging v0.6.0
    (nats/v0.6.0, postgres/v0.5.0) with `Setup.Recorder` in place of v0.4.0.
  - `hybrid-search`'s summary reads "source kind" for "metadata" and adds the active marker;
    `analyses`' and `bound-analyses`' read "origin" for "provenance".
  - `space-switch` drops "the active marker" and settles which chunker search reads (a re-chunk
    leaves both). The live tier read space 1's 3,978 rows through its index in 5.1 ms at depth
    100; a small space may scan sequentially; the index proof runs at depth 10.
  - `ingest`: `client/v0.4.0`, each job's subject followed; `repos` capstone-mikoshi and
    capstone-data-intelligence. `standing-analyses`: content events resolve through covered
    items' SHA-256s.
  - Add `search-client` after `chat-client` (its Decisions; proof: a search shows only the
    selected context's matches under a facet), with the global Upload dialog (the selected
    context, else root, changeable in it) and the activity log's design (`signal-flow`).
    `chat-client` drops search; adds web-components v0.3.0, the child read, citations,
    `save_analysis`, `subagent_result`, notices, the flush pane, `t` (`c` freed).
  - Add `chat-usage` after `chat-client`: per-turn token usage stored and sent, against
    `max_model_len`, at the status bar's end.
  - Add `narrow-layout` after `search-client`: one workspace at narrow widths, tools in one
    place.
  - Add `scroll-regions` after `chat-client` (its Decisions).
- coordinator · roadmap/capstone.data-intelligence.bunrei.toml, `event-stream`: its wait on
  `event-extensions` holds only if Bunrei raises through an outbox; it appends via
  `messaging.Journal`, which already sets extensions.
- coordinator · roadmap/retrieval.toml: the library carries k 60, 100 candidates, `ef_search` 100, and
  the `relaxed_order` scan re-sorted by exact distance.
- coordinator · roadmap/shared-secrets-lint.toml: `repos` gain `capstone-mikoshi` (fourth copy).
- coordinator · roadmap/mikoshi-web-graduation.toml: graduate `sl-context-path`,
  `sl-filter-editor`, `sl-analysis-origin` and `sl-citations` (with `origin-fields.ts`),
  `sl-call-decisions` (with `pending-calls.ts`), `sl-answer-saves` (with `plain-text.ts`), and
  the notices and session stream services, upload queue, and stored flag (web-app-sdk). Gaps:
  `sl-upload-dropzone` lacks a waiting state and a non-failed message; `DocumentItem` lacks a note
  (placement rides `content_type`); at 390px with 200% text, `sl-document-list`'s pagination
  overflows, and `sl-composer` doesn't wrap (its row needs ~382px in a 327px pane; no parts reach
  it); web-app-sdk's upload `Result` hides the completion status; `sl-chat-thread` lacks an agent
  field, citations, and per-item actions; `sl-composer` binds no key and lacks `to`.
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
- capstone-bunrei · goal record: whichever of `.bunrei` `prompts` and `.mikoshi`
  `agent-prompt` is planned first decides override-library sharing.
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
