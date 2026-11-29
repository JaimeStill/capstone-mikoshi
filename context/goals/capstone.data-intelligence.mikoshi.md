# goal · capstone.data-intelligence.mikoshi

- **State:** building
- **Task:** subagent-orchestration
- **Branch:** subagent-orchestration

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
16. [ ] subagent-orchestration
17. [ ] context-history
18. [ ] agent-prompt
19. [ ] pgvector-types
20. [ ] ingest
21. [ ] space-switch
22. [ ] standing-analyses
23. [ ] lineage
24. [ ] sse-event-sequence
25. [ ] event-relay
26. [ ] client-design
27. [ ] items-client
28. [ ] chat-client
29. [ ] admin-overlay
30. [ ] signal-flow
31. [ ] image
32. [ ] foundation-notes

## Task brief · subagent-orchestration

**Problem**

A bound analysis blocks the main agent until its sub-agent answers, so the main agent can't react
to a message, start another sub-agent, or redirect one in the meantime. Messages should go to the
main agent unless they target a sub-agent. The main agent should react or relay, and run several
sub-agents at once. The concurrency primitive is proven in `sdk/`, shaped to graduate into
go-ai.

**Behaviors**

1. **Background tasks.** `sdk/agent`, on the standard library alone, lets a tool start
   background work.
   - The tool's call gets an output at once. The work's result is delivered as items ahead of
     the next model call, and results that arrive together are delivered together.
   - When the model answers without tool calls while tasks run, the loop waits for a task's end
     or a wake from its caller, then calls the model again. It settles only once no task runs.
   - A start over the task limit is refused with an error output.
   - Cancelling the run cancels every task.
   - Wake-ups count toward `MaxCalls`.
2. **The rename.** `bound_analysis` becomes `start_subagent`. A migration renames it in stored
   rules, in pending interactions, and in stored turns' function calls, and its down reverses
   it. The saved item stays a bound analysis.
3. **Starting.** An allowed or approved call answers at once with
   `{"subagent_id", "target", "name", "status": "running"}`, the id being the child session's.
   - At `agent.max_subagents` running children (default 4, `MIKOSHI_AGENT_MAX_SUBAGENTS`), the
     call is refused with an error output naming the limit and the running children's ids.
   - Children run inside the answer's request, which stays open while any child runs.
   - Children start no children of their own.
4. **Children.** A child session has a status: `running`, `paused`, `finished`, `stopped`, or
   `failed`. The session read gains `children`: every child, in start order, each `{"id",
   "call_id", "turn", "target", "name", "status", "item_id", "started_at", "ended_at"}`.
5. **Results.** When a child ends, the main agent receives a `user` message item from the
   service, ahead of its next model call. It holds one JSON object: the child's id, target,
   name, status, `item_id`, and content, or the error for a failed child. A finished child's
   answer is saved as a bound analysis, as before.
6. **The stream.**
   - A child's `text_delta`, `tool_call`, `tool_result`, and `turn_committed` events carry
     `agent`, the child's id.
   - `subagent_started` carries `{"agent", "call_id", "target", "name"}`.
   - `subagent_finished` carries `{"agent", "status", "item_id"}`, with `item_id` only when the
     child finished.
   - `subagent_paused` carries `{"agent", "interactions"}`.
   - `message_redirected` carries `{"agent", "status"}`.
   - No go-messaging event is added.
7. **Messages.**
   - The body gains `to`, a child's id. Without it, the message goes to the main agent. An id
     that names no child of the session is a 404.
   - While the main agent waits only on children, a plain message is taken at once. Otherwise
     plain and interrupting messages behave as before.
   - A message to a running child is taken at the child's next model-call boundary.
   - A message to a paused child is held for it. A plain one answers 202 and is taken after the
     decisions. An interrupting one denies every pending ask with its text as the note.
   - A message to a finished, stopped, or failed child reaches the main agent with a note
     naming the child and its state, and the stream sends `message_redirected`.
   - One lease covers the session and its children, and targeted messages queue on the
     session.
8. **Relay and stop.**
   - `relay_to_subagent` (child id, text) queues a message for a running child. For a finished,
     stopped, or failed child, it resumes the child from its stored turns with a fresh
     `max_calls`. A resume counts toward `max_subagents`. It is checked again against the rules
     on `start_subagent`'s `target`, and a deny refuses it with an error output.
   - `stop_subagent` (child id) cancels a child, which saves nothing and becomes `stopped`.
   - Both tools default to allow and declare no permission key.
   - Only the main agent resumes children.
9. **A resumed answer** is saved as a new bound analysis, placed as the first one was, with the
   relayed message as its instruction and the original call's approval.
   - Every sub-agent analysis's origin gains `subagent_session_id`.
   - A resumed answer's origin also gains `continues`, the child's previous analysis.
   - `mikoshi.item.created`'s `origin` carries both.
10. **Asks.**
    - A child's ask pauses only that child.
    - The answer ends with `interaction_required` once nothing runs, listing every paused ask
      after the main agent's own, each child call as `<start call>/<child call>`.
    - The decisions route resumes each paused child, and the main agent with its own decisions.
    - An interrupting message denies the children's pending asks with its text as the note, and
      the children go on.
11. **Cut off.** A disconnect or shutdown cancels the running children. The session's next
    answer marks them `stopped` and delivers their result items ahead of its first model call.
12. **The prompt.** The service appends the approved sub-agent paragraph, with
    `agent.max_subagents` filled in, to the main agent's instructions only. Children and
    `agent.system_prompt` are unchanged.
13. **Live tier**, gated on the agent endpoint: through Torii's `agent` alias, with allow rules
    on two targets, a message asking for an analysis of each sends two `subagent_started` events
    before any `subagent_finished`. It saves an analysis in each target and ends with `done`.
    The ask test is renamed for `start_subagent`.
14. **Documentation.**
    - The chat doc gains a "Sub-agents" section, and its queue, stop, decisions, and
      configuration sections change.
    - The items doc gains the origin members, and the capability map marks this task built.
    - The root's events note gains the members, on this task's branch.

**Test seams**
- `sdk/agent`'s `Loop` against `aitest`: tasks, waiting, delivery, limit, cancellation.
- The chat domain service against `aitest`, with scripted tool calls.
- The rename migration over stored rules, interactions, and turns.
- The message and decisions routes in the integration tier, events read from the stream.
- `mise run check` and `mise run integration` in capstone-mikoshi; capstone-data-intelligence's
  check.

**Slices**
1. **The background-task primitive** in `sdk/agent` (1).
2. **The rename** and its migration (2).
3. **Detached sub-agents**: start, limit, statuses, `children`, results, the stream, and the
   prompt (3–6, 12).
4. **Routing** (7).
5. **Relay, stop, and resume**, with the origin members (8, 9).
6. **Asks, interrupts, and cut-off** (10, 11).
7. **The live tier** (13).
8. **Documentation**, and the events note on capstone-data-intelligence's branch (14).

**Out of scope**
- Any client view (`chat-client`).
- Nested sub-agents; a resume by the person; children that outlive their request.
- Deciding asks mid-answer; queuing a start over the limit.
- Analysis versions and reruns from origin (`standing-analyses`).
- New go-messaging event types; any change to go-ai, go-web-sdk, sqlate, or Torii.
- Graduating the loop into go-ai.

**Door**

Two-way. The branches revert, and each migration has its down. Clients see the rename, calls
that detach, `to`, and new events. The origin members enter the root's events note, which
`lineage`, `event-relay`, and `signal-flow` read.

## Progress

slices 8/8 committed · standards done (555307f, 2b236c7, f9f4e37) · spec done (2 rounds) · editor —
- plan: currency current in both repositories; the brief's two upgrade slices had already landed on main (922a3de, 11a658f), so they were dropped and the rest renumbered.
- slice 1 (302e026), decided: `OnTaskEnd` hook for deterministic batching; a stop at an ask waits for running tasks and returns their items in `Result.Ended` for the caller to deliver after decisions (slice 6 confirms); a wake always makes a model call; `MaxTasks` 0 means no limit.
- slice 2 (feaeb68): migration 0026 renames the tool in rules, interactions, and turns' function calls; integration passes. Decided: docs/secrets.md's pointer to the renamed live test updated now.
- slice 3 (56a1464): detached starts, per-answer `children` registry in bound.go, migration 0027 (status, name, item_id, started_at, ended_at on `chat_session`), `agent.max_subagents`. Decided: the tool checks the limit before `agent.Start` so the refusal names ids; approval is read at call time (old `approval.sql` lookup removed; slice 5 needs its own); one child per call; the paragraph stays out of saved origins' system prompt; until slice 6 a child's ask fails the child.
- slice 4 (6865220): `to` routing, migration 0028 (`chat_queued_message.child_session_id`), the take decided at take time by the child's status; same-replica wake via a live-answer registry, other replicas by a 1 s queue read while waiting. Decided: a child reads its queue from its second call; `message_started` gains `agent`; the 202 and queued list don't carry the target; the down keeps targeted rows as main-agent messages.
- slice 5 (9a5e4eb): `relay_to_subagent`, `stop_subagent`, resume from stored turns, migration 0029 (`analysis.subagent_session_id`, `continues`). Decided: the original approval is read by joining the parent's interaction; an ask rule on a resume stands on that approval, only a deny refuses; `started_at` moves to the resume and `children` orders by UUIDv7 id; `end_child` keeps the last `item_id` when a run saves nothing; a stop is refused once a child is saving; a child ending at an unanswered call can't resume (slice 6).
- slice 6 (a50b165): paused children, `subagent_paused`, decisions resuming children, interrupts denying children's asks, cut-off sweep at the next answer; migration 0030 (`chat_session.instruction`, `result`); `sdk/agent` `Loop.Await`. Decided: partial decisions refused whole (400); a paused child holds its slot for the answer; the sweep sends no `subagent_finished`; a child paused at a cut-off stays paused. Open: a finished child's undelivered result is lost on a cut-off.
- slice 7 (74cb19b): live test of two allowed sub-agents; 8/8 live runs passed. The model starts them one call at a time, never in parallel, so the started-before-finished margin rests on each child's three calls; it says "saved" before results arrive.
- slice 8 (3e955e2; capstone-data-intelligence 1a705fc): docs, capability map, events note (tightened to its word budget). Open: a `to` message to a child cut off but not yet swept waits, 202, until the next answer.
- spec round 1: 4 gaps. Undelivered ended results lost on a cut-off (5/11), a child's queue unread at its first call (7), and two held results of one child overwriting (5) went to an implementer. A paused child counting toward `max_subagents` (3) escalated.
- escalation, spec gap 3: does a paused sub-agent keep its `max_subagents` slot? no: free it; the limit counts and names only running sub-agents; decisions resume paused ones up to the free slots, the rest stay paused with decisions recorded and resume at a later answer with a free slot.
- spec gaps 1, 2, 4 closed (0e79bb3): results in `chat_child_result` (amended 0030), one row per result, deleted in the turn that delivers it; a child takes its queue at its first call, at launch.
- spec gap 3 closed (5f96d67): a paused sub-agent frees its slot; a decided child waiting for a slot stays paused with `decision_id` (amended 0030), listed in `pending` with its decision, resumed oldest first when a slot frees or at the next answer. Decided: the chat no longer sets `Loop.MaxTasks`; `stop_subagent` answers once the child has ended (fixes the flaky stop test).
- spec round 2: no gaps; check, integration, and the live tier pass. A waiting decided sub-agent also resumes within the same answer once a slot frees.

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
- event-extensions: go-core names no extension and derives none; `ingest` sets `causationid` from the batch in Mikoshi's own code, as the `correlation` package sets `correlationid`. Rejected: correlation constants and a causing-event helper in go-core.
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
- subagent-orchestration: `sdk/agent` runs a tool's work as a background task on the standard library alone: the call answers at once, the result arrives as items at the next model-call boundary, and the loop waits while tasks run, each wake-up counting toward `max_calls`. Rejected: errgroup (outside `sdk/`'s imports; cancels siblings on the first error), and a call that blocks until its sub-agent answers.
- subagent-orchestration: `start_subagent` (renamed from `bound_analysis`, with a migration over rules, interactions, and turns) starts a child session within the answer's request, at most `agent.max_subagents` (4) running; a start over it is an error output. Rejected: queuing a start, children outliving their request, nested sub-agents.
- subagent-orchestration: a message goes to the main agent unless `to` names a child session, and a plain one is taken at once while the main agent waits only on children; one to a finished, stopped, or failed child reaches the main agent with a note and `message_redirected`. Rejected: a 409, and a route per child.
- subagent-orchestration: only the main agent resumes a child, through `relay_to_subagent`, from its stored turns, re-checking the target's rules; the answer saves a new bound analysis whose origin adds `subagent_session_id` and `continues`. Rejected: versions of the first analysis (versions are `standing-analyses`' reruns).
- subagent-orchestration: one lease covers a session and its children. Rejected: a lease per child.
- subagent-orchestration: a child's ask pauses only that child; the answer ends with `interaction_required` once nothing runs. An interrupting message denies the children's pending asks with its text as the note, and they go on. Rejected: deciding asks mid-answer.
- subagent-orchestration: a child has a status (running, paused, finished, stopped, failed); its stream events carry `agent`, beside `subagent_started`, `subagent_paused`, `subagent_finished`, and `message_redirected`; it emits no go-messaging event of its own.
- subagent-orchestration: the service appends this paragraph, `{n}` being `agent.max_subagents`, to the main agent's instructions, outside `agent.system_prompt` and any `agent-prompt` override: "You can start a sub-agent over any context of the tree with start_subagent: it reads that context with search, list, and read, follows your instruction, and saves its answer as an analysis there. The tool answers at once with the sub-agent's id, and the sub-agent works while you go on; at most {n} run at once. Each sub-agent's result reaches you later as a message from the service, not the person, holding its id, status, analysis id, and content. When nothing is left for you but to wait for sub-agents, end your turn; their results will wake you. Use relay_to_subagent to send a sub-agent a further message: a running one reads it at its next step, and a finished, stopped, or failed one resumes with its earlier work and saves a new analysis. Use stop_subagent when a sub-agent's work no longer serves the task. A person's message may name a sub-agent; one naming a sub-agent that isn't running reaches you with a note naming it and its state, for you to resume it, start a new one, or answer yourself."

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
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: give the rules modal a client task (Admin/Settings/Help modal pattern, oriented to the selected context, rules defined from the tree's path over `/api/contexts/{id}/rules` and its `inherited`): in `chat-client`'s summary or its own task after `client-design`.
- coordinator · same file, `bound-analyses`: the summary reads "origin" in place of "provenance".
- coordinator · retro topic: the chat's session create, save, unsave, and queue are state-changing public commands that emit no event, despite messaging.md's one-event rule.
