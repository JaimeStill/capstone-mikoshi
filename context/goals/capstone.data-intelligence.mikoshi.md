# goal · capstone.data-intelligence.mikoshi

- **State:** building
- **Task:** items-client
- **Branch:** items-client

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
20. [ ] items-client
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

## Task brief · items-client

**Problem**

The client's views and side pane are placeholders, so the presenter can't make the dataset's live
context changes, upload its live files, or open an item. The service has no route for an item's
bytes or a context's path of names. This task fills the context workspace: the tree, context
editing, a context's items, the upload, and the item views. The BRIEF redirect adds a file item's
content-and-name identity, item placements, and the workspace's layout.

**Behaviors**

1. `GET` and `HEAD /api/items/{id}/content` serve the item's bytes: its media type, its SHA-256 as
   a strong ETag, `nosniff`, an attachment disposition with its name, and a write deadline widened
   for its size. A matching `If-None-Match` answers 304; an unknown item 404, a malformed id 400.
2. `GET /api/contexts/{id}/path` answers the context's ancestors, root first, ending with the
   context, in the context read's shape. The root's path is the root alone; 404 and 400 as above.
3. The client's new elements are lit elements in its components layer, on web-components' `lit`
   pin, which the client's currency holds.
4. The tab row and the side pane's header show the context's path of names, such as
   `share/psyops`, read through the path route. The root shows as "root".
5. The side pane holds the context-tree browser, a components-layer element that fetches nothing,
   on the WAI-ARIA tree pattern: rows show a name and kind, arrow keys move, expand, and collapse,
   and Enter selects. It sends expand and select events; the app loads children a page at a time.
6. Selecting a context navigates to its view, so the URL stays the one source of the selection. A
   deep link or reload expands the tree to the selected context and marks it.
7. A person can create an explicit or query context under the selected explicit context. A query
   context's filter editor offers `route` and `kind` (text) and `duration` (number), each with only
   its type's operators. A refused filter shows the problem and the failing condition's index.
8. A person can rename the selected context, and move it by picking the new parent in a tree in a
   dialog. The root offers neither. Each 409 (name conflict, own subtree, under a query context)
   shows.
9. A person can delete the selected context. With descendants, a confirmation gives their count
   and repeats the delete with it, showing a changed count. After a delete, the parent opens.
10. A context's view lists its covered items in `sl-document-list`, a page at a time, each mapped
    with its media type as content type and its ingest state as a toned status. Opening an item
    opens its item view under the context.
11. An explicit context's view holds `sl-upload-dropzone`. Each file is created and sent through
    web-app-sdk's uploader with progress and a working cancel, then placed in the context, and the
    list refreshes. A query context's dropzone is disabled and says why.
12. Each unfinished upload's location, name, size, and context are kept in `sessionStorage`. After
    a reload the upload waits for its file; dropping the same file resumes it from the server's
    offset, and a different file fails with the server's problem. A completed but unplaced upload
    is placed when the view mounts.
13. An item view shows a file or record's bytes in `sl-artifact-viewer`, read through the content
    route as text or a Blob as `viewOf` asks. A failed read shows the viewer's error state.
14. An analysis's item view shows its origin in a new components-layer element: kind; context and
    target context, linked; session and turn; served model; instruction and schema, or messages;
    approval; the analysis it continues; and citations, each linking to the cited item.
15. The browser tier and the screenshot review answer `/api/` from fixtures, without a service. The
    screenshot pages include an analysis's item view.
16. A `live` task in the client runs against the Mikoshi `MIKOSHI_URL` names (default
    `http://localhost:8080`), skips when it is unset, and never runs in the check. Over a loaded
    dataset tree it performs the three live steps through the side pane, uploads both live files,
    the Ghost Tape interrupted by a reload between appends and finished by dropping it again, then
    saves a chat answer as an analysis and opens its item view, showing the origin.
17. A file item's identity is its content and name. Completing an upload whose SHA-256 and name
    match an existing file item answers 200 with that item, creates none, and emits no created
    event. Records and analyses keep their rule. A dropped file already placed in the context
    reads "Already in this context".
18. The item read carries `contexts`, the explicit contexts the item is placed in. A context's list
    marks an item covered from below with its placement's path, such as "in
    share/exercise-quiet-harbor".
19. The app fills the viewport: the side pane's tree and the main pane's view scroll on their own,
    with the header and tab row fixed, and gutters and padding are tightened.
20. The docked side pane collapses through the header's Contexts button, also bound to `c`, and the
    choice persists per browser without depending on storage.
21. The context actions are one row of icon buttons, each with a tooltip and an accessible name, in
    the side pane's header; the "Selected:" line and the Root context link are gone. A dialog
    opens with focus on its first field.

**Test seams**
- The service's HTTP API in the integration tier, for the content and path routes, the file
  identity, and the placements.
- The client's page in the browser tier, through the DevTools Protocol, against the fixture API;
  the same page against a running Mikoshi in the live tier.

**Slices**
1. The content route (1).
2. The path route (2).
3. The client's base: `lit`, the fixture API, the path of names (3, 4, 15's server).
4. The context tree (5, 6).
5. Context editing (7–9).
6. A context's items (10).
7. The upload (11, 12).
8. The item view and origin, with the screenshot pages (13–15).
9. The live tier and the client's docs (16).
10. The file identity: the migration, the completion, and the dropzone's note (17).
11. Placements on the item read and in the list (18).
12. The layout: scrolling, collapse with `c`, the actions toolbar, spacing, and dialog focus
    (19–21).

**Out of scope**

A context's activity, an item's stage timeline, and `/signals` (`signal-flow`). An analysis's
versions (`standing-analyses`). The lineage walk. Search, chat, and chat's citations
(`chat-client`). The tool-rules dialog (`rules-client`). Editing a query filter after creation.
Placing, withdrawing, or deleting existing items by hand. Resuming an upload without dropping the
file again.

**Door**

Two-way. The task releases nothing. The two routes and the item read's field are additions. The
file-identity migration is the only schema change; Mikoshi isn't deployed, and a dev database
holding duplicate file items needs `db:reset` once.

## Progress

slices 12/12 committed · standards — · spec — · editor —
- decided, slice 1: downloads get their own Transfer (unlimited size at `transfer_rate`), so the
  write deadline widens for a file's real size; the content route sends `Cache-Control: private,
  no-cache`, as go-web-service's does.
- decided, slice 2: the path statement keeps UNION (cycle-safe) and Go orders the rows by
  following `parent_id`; still one query.
- decided, slice 3: new elements carry the `sl-` prefix they'd keep in web-components
  (`sl-context-path`); a failed path read shows the context's id; the element's styles use lit's
  `css` (the client's Vite plugin rewrites CSS modules only in the stack's packages).
- decided, slice 4: `sl-context-tree` sends expand, collapse, select, and more, and its host owns
  expansion and selection; the root is the top node; a "More" row pages children.
- decided, slice 5: the CSS-module plugin also covers `src/components`; the fixture cursor
  continues by name; the client doesn't check filters itself; a new context opens its view.
- decided, slice 6: `pending` and `cancelled` ingest states are untoned; the list pages by page
  number, showing the read's total.
- decided, slice 7: a waiting upload shows as `sl-upload-dropzone`'s failed state, its message
  asking for the file (web-components v0.2.0 has no waiting state); a dropped file resumes a waiting
  upload by name, size, and context; uploads outlive the view; `chunkSize` is the config's
  `uploadChunkSize`; the fixture speaks the upload protocol itself (web-app-sdk ships no peer).
- web-tooling v0.2.0 → v0.2.1 at web-tooling's maintainer's request (Linux unchanged, no API
  change), committed beside the slices.
- decided, slice 8: an origin's kind is read from its fields (target → bound, `turn_seq` → saved
  answer, else extraction), since the API sends no kind; Origin types sit in the components layer
  and the items domain re-exports them; the host supplies labels and link builders; cited items
  link under the context the citations resolved in.
- decided, slice 9: the live walk sets `uploadChunkSize` with a script CDP adds before each
  document loads, holds the third append through a reload with CDP Fetch interception, and refuses
  a tree that isn't freshly loaded; `MIKOSHI_URL` set but empty means `http://localhost:8080`.
  Proof run passed 6/6 twice against a local Mikoshi.
- redirect, BRIEF: Verify's bring-up named no repository per step and `dataset tree load` for
  `mise run dataset -- tree load`; the brief was corrected.
- redirect, BRIEF: layout feedback and duplicate uploads → rounds 2–3 (every rec accepted; `c`
  toggles Contexts); slices 10–12 added.
- decided, slice 10: the client learns a placement through a new `GET
  /api/contexts/{id}/items/{item}` (204 placed, 404 not), since web-app-sdk's `Result` hides the
  completion's 200 and the PUT always answers 204; a repeated completion of one upload still
  answers 201. The "Already in this context" row borrows the dropzone's failed state (to be
  revisited in slice 12).
- decided, slice 11: `contexts` is aggregated in each item read's own query (earliest placement
  first), and creates return through a plain-column read since sqlate's returning form takes no
  aggregate; the mark rides `DocumentItem.content_type`'s meta line (`audio/ogg · in
  share/psyops`), since v0.2.0 has no note field; a query-only match gets no mark.
- decided, slice 12: "already in this context" is a done row plus a status line; Move, Delete,
  and Settings open focused on their heading (no first field to take it); the live walk accepts an
  existing item with the file's SHA-256 and name. Live runs passed 6/6 twice, the second reusing
  the Ghost Tape item.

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
- items-client: the app maps an API shape to a component's item shape, as `documentItem` does.
  Rejected: renaming the API's fields.

- items-client: a file item's identity is its SHA-256 and name (a partial unique index), so a
  repeated upload resolves to the existing item. Rejected: a client-side check (it leaves an
  unplaced item behind), and identity by SHA-256 alone (the same bytes under two names are two
  files).
- items-client: the item read carries its explicit placements as `contexts`. Rejected: a read per
  item.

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
- coordinator · backlog: a Mikoshi reset leaves the bucket's objects with no blob rows, which the orphan reclaimer never finds; a candidate fix is an `OnReset` step that clears the bucket.
- coordinator · same file, `hybrid-search`: "metadata" reads "source kind"; the summary adds the
  active marker.
- coordinator · same file, `space-switch`: drop "the active marker"; it keeps status, re-embed,
  rollback, and the activation command.
- coordinator · same file, `space-switch`: a re-chunk leaves the old chunker's chunks,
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
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml, `space-switch`: at the default
  depth (100 candidates, `ef_search` 100), the live tier read space 1's 3,978 rows through
  `ix_embedding_space_1` (5.1 ms); a smaller space may read by sequential scan and sort, and the
  index proof runs at depth 10.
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
- coordinator · same file, `bound-analyses`: the summary reads "origin" in place of "provenance".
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
  `sl-filter-editor`, `sl-analysis-origin`, the upload queue (web-app-sdk), and a waiting state on
  `sl-upload-dropzone` (a waiting upload shows as failed, undismissable).
