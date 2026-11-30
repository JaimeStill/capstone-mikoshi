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

Mikoshi's chat answers, cites, asks for decisions, and runs sub-agents, but people can reach it
only through the HTTP API. The client's chat sessions and session views are still placeholders.
The demo walk's search-and-chat step, and the live tier's saved answer, need the chat in the
browser: the answer streaming, its tool calls and sub-agents visible, its citations leading to
items, and its stops decided there. `rules-client` shows the rules an "always allow" writes here.
Search moves to its own task, `search-client`, after this one.

**Behaviors**

1. The session read gives each turn its `citations`, each a handle and its occurrences, resolved
   as `turn_committed` resolves them. A turn that cites nothing has an empty list.
2. A new read returns a sub-agent's transcript under its parent session: the child as `children`
   lists it, with its turns and their citations. It answers 404 for an id that isn't a child of
   the session, and for a parent session of another context.
3. The chat sessions view lists the context's sessions a page at a time, newest first, each
   linking to its session view, with saved sessions marked. Its composer creates a session on the
   first message sent, opens that session's view, and streams the answer there.
4. The session view shows the session's turns in `sl-chat-thread`. The person's messages show as
   text, the answer as Markdown, and each tool call and output, the `history` tool's included, as
   the thread's verbose items. A streaming answer grows in place, shown as streaming until it
   ends. `done` ends it quietly. An `error` shows its message.
5. The answer's stream belongs to the page, not the view. Navigating to an item and back leaves
   the answer running, and the session view shows it still streaming.
6. Each `[hN]` in an answer links to the item view of the handle's first occurrence, under the
   session's context. `sl-citations`, an element that fetches nothing, lists each handle the
   session's answers cite with every occurrence: the item, by its name once read, the source
   kind, and the span. Each occurrence links to its item. Citations show the same after a reload.
7. A message can be sent as an interrupt. While this page's answer streams, a message the
   service queues (202) shows as queued, then takes its place in the thread when
   `message_started` announces it. After a reload, the session read's queued messages show as
   queued.
8. While an answer streams, the composer's stop control and Escape both cancel it. Escape does
   this only when no dialog or modal drawer is open. The thread keeps what was committed. Messages
   the cancelled answer took show as queued.
9. When `interaction_required` arrives, or a session read lists pending calls without a
   `decision`, the view asks for a decision on each call. It shows the tool, its arguments, and
   whose call it is: the main agent's or a sub-agent's. Each call is approved or denied, a denial
   with an optional note, and an approval may be "always allow". The decisions are sent together,
   and the view streams the resumed answer. A refusal shows its problem, and the calls stay
   undecided.
10. An agent switch names the main agent, then each sub-agent with its name, target, and status.
    It shows one agent's thread at a time, and new sub-agents and status changes appear as their
    events arrive. A sub-agent's thread is built from its tagged events while the stream is open,
    and from its transcript read otherwise. Its saved analysis links to its item view. The
    composer sends to the agent shown, as `to` for a sub-agent. While an ended sub-agent
    (finished, stopped, or failed) is shown, the composer is disabled, with a note that the
    sub-agent has ended.
11. Each answer committed by the main agent can be saved as an analysis, under a name the person
    gives or the service's default. Once saved, the view links to the new analysis's item view.
12. The session view saves and unsaves the session, and shows which it is.
13. In the browser tier, a streamed answer cites items in the selected context. In the live tier,
    against a running Mikoshi, the demo walk sends a message from the session view, the answer
    streams to its end, and the walk saves it from the view and opens the analysis's origin.

**Test seams**
- The chat's HTTP API, which the domain's handler and integration tests exercise.
- The client against the browser tier's fixture API, which adds sessions, the message and
  decisions streams, the child read, saving, and analyses. The live tier runs against a running
  Mikoshi.

**Slices**
1. **Turn citations in the session read.** Behavior 1, through the HTTP API, with the chat docs.
2. **The sub-agent transcript read.** Behavior 2, with its statement, route, and docs.
3. **Sessions and a streamed answer.** The page's session stream service, the sessions view, a
   session created on the first message, and the session view streaming into the thread
   (behaviors 3–5). The fixtures stream a scripted answer.
4. **Citations.** `sl-citations` and the handle links, live and after a reload (behavior 6),
   with the browser-tier proof.
5. **Interrupt, queue, and cancel.** Behaviors 7 and 8.
6. **Decisions.** Asking, approving, denying, "always allow", and resuming (behavior 9).
7. **The agent switch.** Sub-agents' threads, `to`, and the disabled composer for an ended
   sub-agent (behavior 10).
8. **Saving.** An answer saved as an analysis, and the session saved and unsaved (behaviors 11
   and 12).
9. **The live walk and the review.** The live tier's chat step through the view (behavior 13),
   the screenshot pages for the chat and session views, and the client docs' views table, open
   questions, and demo walk.

**Out of scope**

- The search view, its header field, and its facet filters (`search-client`).
- The tool-rules dialog (`rules-client`).
- A citation's walk to the source bytes (`lineage`).
- Changes to web-components or web-app-sdk. Their gaps are recorded for later.
- Resuming an ended sub-agent from a person's message.
- A route that cancels an answer queued from another page.

**Door**

Two-way. The new read field and the new route add to the API without changing it, and the client
ships embedded in the service with no release.

## Progress

slices 0/9 committed · standards — · spec — · editor —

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

- chat-client: an answer's stream belongs to the page, through a session stream service in
  `web/src/sdk` that outlives navigation, as uploads do; Escape and the stop control abort it.
  Rejected: a stream owned by the session view (navigating to a cited item would disconnect, and
  the service cancels a disconnected answer and its sub-agents).
- chat-client: a session is created by the first message sent from the sessions view's composer.
  Rejected: a New session button (it leaves empty sessions).
- chat-client: citations are a local `sl-citations`, and `[hN]` is rewritten into relative item
  links before `sl-chat-thread` renders. Rejected: a citation feature in web-components'
  `sl-chat-thread` now.
- chat-client: the session read carries each turn's `citations`, from the service's resolver.
  Rejected: resolving handles in the client from stored tool outputs.
- chat-client: the message route's 202 arrives through `Client.stream` as a decode problem with
  status 202, which the client treats as "queued" and matches through `message_started`; the
  body is lost until web-app-sdk returns a non-stream 2xx body.
- chat-client: the `history` tool's output shows as any tool's output in the verbose thread.
  Rejected: a dedicated event rendering (`sl-event-log` is `signal-flow`'s).
- chat-client: one agent's thread shows at a time through an agent switch, and `to` follows it.
  Rejected: a stacked section per sub-agent.
- chat-client: `GET /api/contexts/{id}/sessions/{session}/children/{child}` reads a sub-agent's
  transcript; every other session route still answers 404 for a child.
- chat-client: while an ended sub-agent is shown, the composer is disabled with a note. Rejected:
  resuming it from a person's message (only the main agent's `relay_to_subagent` resumes).
- search-client: search is a `role="search"` field in the header between the title and the
  actions, bound to `/`; the tab row is Context and Chat. Rejected: a Search tab.
- search-client: results stay at `/contexts/{context}/search`, `q` and the facets in the URL
  query, scoped to that context's subtree. Rejected: a flat `/search?context=` route.
- search-client: hits show in `sl-search-results`, one match per hit and item, id
  `<text_sha256>/<item_id>`; facets are written in `sl-filter-editor`, extended with a time type
  and per-field operators and values. Rejected: a local hits element, a new facet element.

## Pending edits

- coordinator · context/web-client.md (the backlog entry's summary is at its budget): add webappgen findings from web-shell's inject: when the base is `/`, `mountClient` emits both the `/` not-found branch and the `Mount` branch and a dead `strings` import; inject doesn't add `client.go` to the composition root's `doc.go` layer list; the `# Written by webappgen` header its integration test requires conflicts with comments.md; the browser tier's `ENTRY` and `RENDER_BLOCKING` constants aren't tied to the Go package's `Entry` and `RenderBlocking`; the service's check builds the client twice, and ci.yml's check job builds it again; the root `currency` doesn't run the client's (`mise -C web run currency`), so the client's pins fall behind unreported. Add a go-web-sdk-template finding too: the template ships the older 84-line `scripts/currency.sh`, without the Dockerfile scans or HOLDS; sqlate's and go-database's shared script is current; go-web-sdk also runs the older 80-line script.
- coordinator · retro topic: settle how a document references another repository's document. lint-references can't resolve `context/chunks.md` in capstone-data-intelligence, so Mikoshi's migration headers link it by GitHub URL.
- coordinator · retro topic: go-database's admin service checks statements in `Verify` only through a `Seeder`, so `POST /admin/database/schema/verify` checks no statements unless the service's seeder does. Mikoshi's `data.Seeder` checks none; Mikoshi checks its statements at startup instead (`data.Database.Verify`, docs/admin.md).
- architecture · standards/go-elemental/principles/construction-and-execution.md: state the exception for an interface that must stay standard-library-only (go-web-sdk's `upload.Store.Create` takes six positional inputs after ctx, since a struct would make implementers import go-web-sdk).
- architecture · principles/rolling-currency.md: add a specification revision a library implements (pinned in its source, read from its registry such as datatracker) to the versions the principle covers, naming go-web-sdk's `DraftRevision` and web-app-sdk's `DRAFT_REVISION`.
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
- coordinator · backlog: a Mikoshi reset leaves the bucket's objects with no blob rows, which the orphan reclaimer never finds; a candidate fix is an `OnReset` step that clears the bucket.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: `hybrid-search`'s summary reads
  "source kind" for "metadata" and adds the active marker; `space-switch`'s drops "the active
  marker" and settles which chunker search reads, as a re-chunk leaves the old chunks and search
  returns both;
  `analyses`' and `bound-analyses`' read "origin" for "provenance".
- coordinator · roadmap/retrieval.toml: record k 60, 100 candidates, `ef_search` 100, and the
  `relaxed_order` scan re-sorted by exact distance, for the library to carry.
- coordinator · roadmap/shared-secrets-lint.toml: `repos` gain `capstone-mikoshi` (fourth copy).
- coordinator · retro topic: sqlate's postgres native forms don't flag full-text search (`@@`,
  `ts_rank_cd`, `*_tsquery`, `to_tsvector`).
- coordinator · retro topic: sqlate doesn't classify PostgreSQL's shutdown errors (57P01
  terminating connection, 57P03 shutting down, an unexpected EOF on connect) as
  `ErrConnectionFailed`, so during a database shutdown Mikoshi's reads briefly answer 500 instead
  of 503: items' covered read under search, and likely items' and contexts' routes.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml, `space-switch`: at the default
  depth (100 candidates, `ef_search` 100), the live tier read space 1's 3,978 rows through
  `ix_embedding_space_1` (5.1 ms); a smaller space may read by sequential scan and sort, and the
  index proof runs at depth 10.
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
- coordinator · retro topic: the chat's session create, save, unsave, and queue are state-changing public commands that emit no event, despite messaging.md's one-event rule.
- coordinator · backlog: a cap on one history call's scan; the live tier measured one call
  scanning 2,475 entries in 46 ms.
- coordinator · retro topic: `domain/chat/history.go` repeats `admin/database.StateReset`'s type as a string.
- coordinator · mikoshi.toml, `ingest`: `client/v0.4.0`, each job's subject followed; `repos`
  capstone-mikoshi and capstone-data-intelligence. `standing-analyses`: content events resolve
  through covered items' SHA-256s.
- coordinator · backlog: an ingest retry route (fresh idempotency ID).
- go-messaging · next-minor list: a changed `ack_wait` or `max_deliver` refuses startup
  ("consumer already exists"); the outbox can't enqueue on a work queue, so `ingest` enqueues
  inside its transaction before commit.
- capstone-data-intelligence · dataset/dataset.json: OPORD v2's (`opord-26-03-v2.docx`)
  `contexts` names `share/operations-planning/exercise-quiet-harbor`, which the live move step
  relocates under `share`, so `.showcase` `demo-load` resolving that path after the steps fails.
  Name the path the context has after the move, or resolve the file's placement before the steps.
- coordinator · roadmap/mikoshi-web-graduation.toml: the summary adds `sl-context-path`,
  `sl-filter-editor`, `sl-analysis-origin`, the upload queue and stored flag (web-app-sdk), and
  gaps: `sl-upload-dropzone` has no waiting state (a waiting upload shows as failed,
  undismissable) and shows a message only on a failed row; `DocumentItem` has no note field (the
  placement mark rides `content_type`); `sl-document-list`'s pagination overflows its pane at 390px
  with 200% text; web-app-sdk's upload `Result` hides the completion's status, which Mikoshi's
  placement read works around.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: add `search-client` after
  `chat-client` (repos `capstone-mikoshi`; summary from the search-client Decisions; proof "In the
  browser tier, a search shows only the selected context's matches under a facet."). The
  `plan` session that follows this task applies it directly if it runs.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml, `chat-client`: drop search from
  the summary; add the agent switch, the child transcript read, and the turns' citations; proof
  reads "In the browser tier, a streamed answer cites items in the selected context; the live tier
  saves a streamed answer from the session view."
- coordinator · roadmap/mikoshi-web-graduation.toml: gaps — `sl-chat-thread` has no agent field
  or citation rendering; `sl-composer` has no interrupt or `to` control; `sl-search-results`'
  fixed prompt and whole-query marks; pieces to graduate: `sl-citations`, the agent switch, the
  session stream service.
- web-app-sdk · next-minor list: `Client.stream` discards a non-`text/event-stream` 2xx body as a
  decode problem, so a route answering either a stream or JSON loses its 202 body.
