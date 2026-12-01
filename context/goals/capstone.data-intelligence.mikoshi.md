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

Mikoshi's chat answers, cites, asks for decisions, and runs sub-agents in the browser. But the session view crowds every tool into one scrolling column: the thread is
held short inside a pane that scrolls too, the answers to save show raw Markdown, and the save
form doesn't fit. The chat view should be only the chat, sized to the pane, with its other tools
on demand, and the agent able to save an analysis itself. The side pane should give its space to
the workspace.

**Behaviors**

1. The session read gives each turn its `citations`, each a handle and its occurrences, resolved
   as `turn_committed` resolves them; a turn citing nothing has an empty list.
2. A new read returns a sub-agent's transcript under its parent session, as `children` lists it,
   with its turns and their citations; 404 for an id that isn't the session's child, or a parent
   of another context.
3. The main agent's `save_analysis` tool saves the Markdown `content` it is given under `name` as
   an analysis in the session's context. The origin takes a saved answer's shape: context,
   session, the calling turn's number, the messages asked, the system prompt, the model, and the
   content's `[hN]` resolved over the session. The tool outputs the item's id. It defaults to
   allow, and rules can make it ask or deny. Sub-agents don't get it.
4. Unsaving a session sets its last activity to now, so it is idle from the unsave.
5. The chat sessions view lists the context's sessions a page at a time, newest first, each
   linking to its view, saved ones marked. Its composer creates a session on the first message,
   opens its view, and streams the answer there.
6. The session view fills the main pane: a toolbar row (the agent select at the start, the action
   buttons at the end), the thread taking the remaining height and scrolling alone, and the input
   row at the foot. It shows no heading, and at 390px with 200% text nothing scrolls sideways.
7. The thread shows the person's messages as text, the answer as Markdown, and each tool call and
   output as verbose items. A streaming answer grows in place until `done`; `error` shows its
   message. The answer belongs to the page, so navigating away and back finds it still streaming.
8. In any composer, Enter sends and Shift+Enter adds a newline; a key pressed during IME
   composition does neither. While an answer streams, the send control is Stop, Enter queues,
   Ctrl+Enter (⌘+Enter on macOS) sends as an interrupt, and the placeholder says so. Stop and
   Escape cancel the answer, Escape only when no dialog or modal drawer is open. The thread keeps
   what was committed.
9. A queued message (202) shows in a strip above the input until `message_started` takes it into
   the thread, as do the read's queued messages after a reload and those a cancelled answer took.
10. Each `[hN]` links to the item view of the handle's first occurrence. The Citations button
    opens a dialog listing every handle with each occurrence (item by name, source kind, span,
    linked), and the lineage placeholder; it shows the same after a reload.
11. Calls waiting on a decision show inline at the end of their agent's thread, with the tool, its
    arguments, and approve or deny (a note on a denial, "always allow" on an approval). Choices
    made in any thread go into one draft. Send decisions sends them all once each call is chosen,
    and until then it says how many are chosen and links to the agent still waiting. A sub-agent's
    paused calls show as waiting while the answer streams. The resumed answer streams. A refusal
    shows its problem and the choices stay.
12. A page-level notices service holds keyed notices and announces each once in a polite live
    region. The header's Notices button shows their count and opens a list of them as links. A
    session with calls waiting has a notice linking to it, cleared once they are decided.
13. The agent select names the main agent, then each sub-agent with its target and status, marking
    an agent with a decision waiting, and updates as events arrive. It shows one agent's thread,
    keeps it in the URL, and sends to it (`to`). A shown sub-agent's saved analysis links from the
    toolbar. While an ended sub-agent shows, the input is disabled with a note.
14. The Answers button opens a dialog listing the main agent's committed answers as plain-text
    previews. Each saves as an analysis under a name given or the service's default, then links
    to its item view.
15. The save-session toggle saves and unsaves the session, pressed while saved, its hint saying
    what unsaved means.
16. The docked side pane meets the screen's edge, the header, and the main pane with no gutter,
    gap, frame, or visible heading, and `t` toggles it in place of `c`; Help lists `t`.
17. In `sl-chat-thread`, a Markdown table's cells don't break mid-word, and a wide table scrolls
    sideways. `sl-drawer` gains a frameless docked mode whose heading stays for assistive
    technology alone.
18. In the browser tier, a streamed answer cites items in the selected context. In the live tier,
    the walk sends a message from the session view, the answer streams to its end, and the walk
    saves it from the Answers dialog and opens the analysis's origin.

**Test seams**
- The chat's HTTP API, through the domain's handler and integration tests, the `save_analysis`
  tool included.
- web-components' unit and browser tiers.
- The client against the browser tier's fixture API; the live tier against a running Mikoshi.

**Slices**

Committed: 1–9 (citations and the child read; the views, streaming, queue, decisions, agents,
saving, the live walk).

10. **web-components current.** Node 26.14.0 and marked 18.4.0, done when its currency command
    exits 0.
11. **web-components fixes.** Behavior 17, with tests, examples, docs, and the changelog's v0.3.0
    section; tagged at SHIP.
12. **`save_analysis`.** Behavior 3, with docs.
13. **The unsave clock.** Behavior 4, with docs.
14. **The pane-filling session view.** Behaviors 5–9: the layout, keys, and the queued strip.
15. **Toolbar tools.** Behaviors 10, 14, and 15.
16. **Inline decisions and notices.** Behaviors 11 and 12.
17. **The agent select.** Behavior 13.
18. **The side pane's gutters and `t`.** Behavior 16 as far as the page's own CSS and keys reach.
19. **The live walk and the review.** Behavior 18, the captures, and the client docs.
20. **Checkpoint after SHIP tags web-components v0.3.0**, on `chat-client`: the client's pin moves
    to v0.3.0, the side pane takes the frameless docked mode (behavior 16 complete), the captures
    are retaken, and the check passes before Mikoshi publishes.

**Out of scope**

- Search, its header field, its facets, and `/` (`search-client`).
- The global Upload dialog and the event log (`search-client`, `signal-flow`).
- The tool-rules dialog (`rules-client`), and the lineage walk (`lineage`).
- Changes to web-app-sdk; resuming an ended sub-agent from a message; cancelling another page's
  answer; deciding a sub-agent's call mid-answer.

**Door**

One-way for the web-components v0.3.0 tag, which outside consumers install.
Everything else is two-way: Mikoshi's tool and unsave change add to the API without breaking it,
and the client ships embedded in the service.

**Release**

- web-components `v0.3.0`.

## Progress

slices 19/20 committed (20 is the post-tag checkpoint; 10–11 in web-components) · standards done
  (0eac0d4; 9deaf40, 87b2932, 2d0350f) · spec: one gap (visible Decisions heading), closed · editor —
- slice 20 also deletes panes.test.ts's `"frameless" in drawer` skip guard and the "v0.2.0 ignores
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

- chat-client: the message route's 202 arrives through `Client.stream` as a decode problem with
  status 202, which the client treats as "queued" and matches through `message_started`; the
  body is lost until web-app-sdk returns a non-stream 2xx body.
- chat-client: the `history` tool's output shows as any tool's output in the verbose thread.
  Rejected: a dedicated event rendering (`sl-event-log` is `signal-flow`'s).
- chat-client: while an ended sub-agent is shown, the composer is disabled with a note. Rejected:
  resuming it from a person's message (only the main agent's `relay_to_subagent` resumes).
- chat-client: a saved answer's link doesn't survive a reload: the session read names no
  analyses saved from its turns (a later task may add them).
- chat-client: `sl-answer-saves` lists the answers to save in the Answers dialog, as
  `sl-chat-thread` has no per-item actions.
- chat-client: the session view is only the chat (agent select and actions / thread / input),
  other tools on demand. Rejected: sections in one scrolling column.
- chat-client: `save_analysis` saves model-written `name` and `content` with a saved answer's
  origin, default allow; the Answers dialog stays. Rejected: the tool alone, the latest answer by
  reference, ask by default.
- chat-client: Enter sends, Shift+Enter newlines; streaming, Enter queues, Ctrl/⌘+Enter
  interrupts, bound in the view. Rejected: a send-mode toggle; keys in web-components.
- chat-client: decisions inline per agent thread, one client draft, one POST; a page notices
  service. Rejected: a decisions dialog; partial decisions; toasts.
- chat-client: unsave sets `active_at` to now. Rejected: an `unsaved_at` column.
- chat-client: the flush pane uses `sl-drawer`'s frameless docked mode (web-components v0.3.0),
  tagged at SHIP before Mikoshi's pin moves on `chat-client`. Rejected: a local pane element; a
  separate web-components task.
- search-client: search is a `role="search"` field in the header between the title and the
  actions, bound to `/`; the tab row is Context and Chat. Rejected: a Search tab.
- search-client: results stay at `/contexts/{context}/search`, `q` and the facets in the URL
  query, scoped to that context's subtree. Rejected: a flat `/search?context=` route.
- search-client: hits show in `sl-search-results`, one match per hit and item, id
  `<text_sha256>/<item_id>`; facets are written in `sl-filter-editor`, extended with a time type
  and per-field operators and values. Rejected: a local hits element, a new facet element.

## Pending edits

- coordinator · context/web-client.md (its backlog summary is at budget), webappgen findings from
  web-shell's inject: with base `/`, `mountClient` emits both the not-found and `Mount` branches
  and a dead `strings` import; `client.go` is missing from the root's `doc.go` layer list; the
  required `# Written by webappgen` header breaks comments.md; the browser tier's `ENTRY` and
  `RENDER_BLOCKING` aren't tied to Go's `Entry` and `RenderBlocking`; the client builds twice in
  the check and again in ci.yml; root `currency` skips `mise -C web run currency`.
  go-web-sdk-template and go-web-sdk ship older `scripts/currency.sh` (no Dockerfile scans or
  HOLDS); sqlate's and go-database's are current. And: web-app-sdk, the stack's first JavaScript
  library to pin Go, pins it for its browser tier's test-only Go peer.
- coordinator · retro topics:
  - Settle how a document references another repository's: lint-references can't resolve
    `context/chunks.md` in capstone-data-intelligence, so Mikoshi's migration headers link it by
    GitHub URL.
  - go-database's admin `Verify` checks statements only through a `Seeder`, so
    `POST /admin/database/schema/verify` checks none of Mikoshi's, whose `data.Seeder` checks none;
    Mikoshi checks them at startup (`data.Database.Verify`, docs/admin.md).
  - sqlate's postgres native forms don't flag full-text search (`@@`, `ts_rank_cd`, `*_tsquery`,
    `to_tsvector`).
  - sqlate doesn't classify PostgreSQL's shutdown errors (57P01, 57P03, an unexpected EOF on
    connect) as `ErrConnectionFailed`, so during a database shutdown Mikoshi's reads (items'
    covered read, likely items' and contexts' routes) briefly answer 500, not 503.
  - The chat's session create, save, unsave, and queue are state-changing public commands that
    emit no event, despite messaging.md's one-event rule.
  - `domain/chat/history.go` repeats `admin/database.StateReset`'s type as a string.
  - lint-references skips every `See ../docs/...` reference under `web/` ("no docs/ in this
    repository or beside it"), so a stale one there passes the check.
- coordinator · backlog:
  - A Mikoshi reset leaves the bucket's objects with no blob rows, which the orphan reclaimer
    never finds; an `OnReset` step clearing the bucket could fix it.
  - A cap on one history call's scan (the live tier measured 2,475 entries in 46 ms).
  - An ingest retry route (fresh idempotency ID).
  - At 390px with 200% text the page scrolls vertically beside the main pane, though
    `web/src/app.css` says it never scrolls (may predate `chat-client`).
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml:
  - `sse-codec`: the summary ends "Released as go-core v0.14.0." in place of "which carries its
    unreleased main" (v0.13.0 shipped it).
  - `context-events`: repos gain `go-messaging`; the summary reads go-messaging v0.6.0
    (nats/v0.6.0, postgres/v0.5.0) with `Setup.Recorder` in place of v0.4.0.
  - `hybrid-search`'s summary reads "source kind" for "metadata" and adds the active marker;
    `analyses`' and `bound-analyses`' read "origin" for "provenance".
  - `space-switch`'s summary drops "the active marker" and settles which chunker search reads, as
    a re-chunk leaves the old chunks and search returns both. At the default depth (100
    candidates, `ef_search` 100), the live tier read space 1's 3,978 rows through
    `ix_embedding_space_1` (5.1 ms); a smaller space may read by sequential scan and sort, and
    the index proof runs at depth 10.
  - `ingest`: `client/v0.4.0`, each job's subject followed; `repos` capstone-mikoshi and
    capstone-data-intelligence. `standing-analyses`: content events resolve through covered
    items' SHA-256s.
  - Add `search-client` after `chat-client` (its Decisions; proof: a search shows only the
    selected context's matches under a facet); `chat-client` drops search; adds web-components, the child
    read, citations, `save_analysis`, notices, the flush pane, `t` (`c` freed). Plan with search-client: a global
    Upload dialog targeting the selected context (root if none), changeable in it; and the
    context's activity log's design (`signal-flow`).
- coordinator · roadmap/capstone.data-intelligence.bunrei.toml, `event-stream`: its wait on
  `event-extensions` holds only if Bunrei raises through an outbox; it appends via
  `messaging.Journal`, which sets extensions today.
- coordinator · roadmap/retrieval.toml: record k 60, 100 candidates, `ef_search` 100, and the
  `relaxed_order` scan re-sorted by exact distance, for the library to carry.
- coordinator · roadmap/shared-secrets-lint.toml: `repos` gain `capstone-mikoshi` (fourth copy).
- coordinator · roadmap/mikoshi-web-graduation.toml: graduate `sl-context-path`,
  `sl-filter-editor`, `sl-analysis-origin` and `sl-citations` (with `origin-fields.ts`),
  `sl-call-decisions` (with `pending-calls.ts`), the notices and session stream services, and
  the upload queue and stored flag (web-app-sdk). Gaps: `sl-upload-dropzone` lacks a waiting state
  and a non-failed message; `DocumentItem` lacks a note (placement rides `content_type`); at 390px
  with 200% text, `sl-document-list`'s pagination overflows, and `sl-composer` doesn't wrap (its row needs
  ~382px in a 327px pane; no parts reach it); web-app-sdk's upload `Result` hides the completion status;
  `sl-chat-thread` lacks an agent field and citations; `sl-composer` binds no key and lacks `to`.
- coordinator · docs/data-intelligence.md, "The presentation": `.showcase` `acceptance` owns the
  scripted recovery; `.mikoshi` `admin-overlay` covers Bunrei's pending prompt-tuning backlog
  edit, which Bunrei's sync drops.
- architecture · standards/go-elemental/principles/construction-and-execution.md: state the
  exception for an interface that must stay standard-library-only (go-web-sdk's
  `upload.Store.Create` takes six positional inputs after ctx, since a struct would make
  implementers import go-web-sdk).
- architecture · principles/rolling-currency.md: add a specification revision a library
  implements (pinned in its source, read from its registry such as datatracker) to the versions
  the principle covers, naming go-web-sdk's `DraftRevision` and web-app-sdk's `DRAFT_REVISION`.
- capstone-data-intelligence · context/events.md, on `event-relay`'s branch: "The browser's
  transport" says the relay also serves Bunrei's job subjects for Mikoshi's jobs.
- capstone-data-intelligence · dataset/dataset.json: OPORD v2's (`opord-26-03-v2.docx`)
  `contexts` names `share/operations-planning/exercise-quiet-harbor`, which the live move step
  relocates under `share`, so `.showcase` `demo-load` fails to resolve it after the steps. Name the
  moved path, or resolve the placement before the steps.
- capstone-bunrei · goal record: override-library sharing is decided at whichever of `.bunrei`
  `prompts` and `.mikoshi` `agent-prompt` is planned first.
- go-ai · next-minor list: `aitest.ChatReply` scripts tool calls; `ChatRequest` decodes `tools`
  and a tool message's `tool_call_id`. go-ai exports no JSON codec for `protocol.Item` (Mikoshi's
  chat keeps its own Open Responses-shaped one, `domain/chat/entities.go`), and `protocol.Usage`
  has no JSON tags.
- go-web-sdk · next-minor list: `EventSender` refuses sends once the stream's context ends, so
  Mikoshi's chat writes its shutdown `error` with go-core's `sse.Encoder` after `Serve` returns
  (`domain/chat/handler.go`); a final-event hook on `EventStream` would carry it.
- go-messaging · next-minor list: a changed `ack_wait` or `max_deliver` refuses startup
  ("consumer already exists"); the outbox can't enqueue on a work queue, so `ingest` enqueues
  inside its transaction before commit.
- web-app-sdk · next-minor list: `Client.stream` drops a non-SSE 2xx body, such as a queued 202.
