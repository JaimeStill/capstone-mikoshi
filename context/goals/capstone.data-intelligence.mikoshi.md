# goal · capstone.data-intelligence.mikoshi

- **State:** building
- **Task:** bound-analyses
- **Branch:** bound-analyses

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
15. [ ] bound-analyses
16. [ ] context-history
17. [ ] agent-prompt
18. [ ] pgvector-types
19. [ ] ingest
20. [ ] space-switch
21. [ ] standing-analyses
22. [ ] lineage
23. [ ] sse-event-sequence
24. [ ] event-relay
25. [ ] client-design
26. [ ] items-client
27. [ ] chat-client
28. [ ] admin-overlay
29. [ ] signal-flow
30. [ ] image
31. [ ] foundation-notes

## Task brief · bound-analyses

**Problem**

The chat runs every tool the model calls and can't reach past the session's context. It needs a
policy deciding each call (allow, deny, or ask), an answer that stops for the person's response
and resumes from saved state, a queue a person can send past, and an analysis bound to another
context that runs only on approval, its origin naming both contexts and the approval. The policy
and the pause are proven in `sdk/`, shaped to graduate into go-ai.

**Behaviors**

1. **The policy.** `sdk/agent` checks every tool call against rules, each a tool, an optional
   argument with its values, and an effect: a deny wins, then ask, then allow, then the tool's
   declared default. A denied call's output is an error the model reads. A tool may declare a
   permission key (an argument) and a normalizing step that runs before the check.
2. **Stop and resume.** A model call's allowed and denied calls run; when any call asks, the loop
   reports the turn and returns its pending calls. Resume takes one decision per pending call
   (approve, or deny with an optional note), checks the policy again (a deny added since wins),
   runs the approved calls, sends a denial as `{"error": "the person denied the call", "note"}`,
   and continues, stopping again at the next ask.
3. **Stored rules.** Rules attach to a context, apply down its subtree, and are deleted with it.
   The search, list, read, and extract tools default to allow. A context's effective rules (its
   own and those on its path to the root) come from one recursive query over the parent chain,
   standard tier as the contexts walks are, serving both the check and the read. A deny anywhere
   on the path wins; otherwise the nearest matching allow or ask decides.
4. **Rule routes.** `GET` and `POST /api/contexts/{id}/rules` and `DELETE .../rules/{rule}`. The
   read returns the context's rules and its ancestors' as `inherited`. An add answers 201 with
   the rule's id; a rule is never updated. An unknown tool, an argument the tool doesn't declare,
   an effect other than allow, deny, or ask, or an empty value list is 400 naming the rule. Each
   edit emits `mikoshi.chat.rule.added` or `mikoshi.chat.rule.removed`, its subject the context.
5. **The stop.** The chat commits the turn, stores each pending call (session, turn, call id,
   tool, arguments), releases the lease, and ends the stream with `interaction_required`,
   `{"interactions": [{"id", "call_id", "name", "arguments"}]}`. The session read gains
   `pending`. A pending call outlives a restart and lasts as long as its session.
6. **The response.** `POST .../sessions/{session}/decisions` with
   `{"decisions": [{"call_id", "decision", "note", "always"}]}` takes the lease and answers 200
   with the resumed answer's stream, the message route's events and endings. A body that doesn't
   decide every pending call exactly once is 400; nothing pending is 409. It emits one
   `mikoshi.chat.interaction.decided`: session, each call's interaction, tool, and decision,
   never the arguments. Each decision records its id, time, and request id, with no approver.
7. **Always allow.** An approval with `always` writes an allow rule at the session's context on
   the tool's permission key and the call's value, or for the whole tool when it declares none;
   the decided event names the rule, and no `rule.added` is emitted.
8. **The queue.** The message body gains `interrupt`. A plain message waits for the answer to
   settle and starts the next loop run on the same stream; an interrupting one is taken at the
   next model-call boundary, the call or tool in flight finishing first. While calls are pending,
   a plain message answers 202 and waits for the resumed answer to settle, and an interrupting one
   takes the lease, denies the pending calls with its text as the note, and answers 200. The
   default system prompt tells the model a message mid-answer may change the task.
9. **The bound analysis.** A fifth tool takes a target context, by id or by path from the root
   (the contexts service resolves paths; the tool normalizes to an id before the check), an
   instruction, and a name. Its default is ask and its permission key the target. An unknown
   target is an error output.
10. **The sub-agent.** An approved call runs a child session bound to the target, under the same
    agent settings, its tools search, list, and read over the target, numbering its own handles.
    Child sessions stay out of the session list and are deleted with their parent. An ask in the
    child stops the whole answer; its pending calls appear in the parent's `pending`, are decided
    through the parent's route, and resume the child, then the parent.
11. **The result.** The child's answer is saved as a markdown analysis, placed in the target when
    explicit. Its origin is a third shape (instruction and system prompt, no turn, no schema)
    naming the source context, the target context, the parent session, the served model, the
    citations, and the approval's facts. The tool output is the item's id and content.
12. **Created event.** `mikoshi.item.created`'s `origin` gains the target context and the
    approval's facts.
13. **Live tier**, gated on the agent endpoint: through Torii's `agent` alias, an answer stops on
    the bound-analysis tool, and an approval resumes it to a saved analysis.
14. **Documentation.** The chat doc gains the policy, rules and their routes, the stop, the
    decisions route, `interrupt`, the fifth tool, and child sessions; the items doc the third
    origin shape and target placement; the capability map marks this task's part built. The
    root's events note gains `mikoshi.chat.rule.added`, `mikoshi.chat.rule.removed`,
    `mikoshi.chat.interaction.decided`, and the origin's target context and approval, on this
    task's branch.

**Test seams**
- `sdk/agent`'s `Loop` (policy, stop, resume, permission key, normalizing) against `aitest`.
- The chat domain service: rules and their recursive composition, stop and resume, the queue,
  and the bound analysis, against `aitest` with tool calls scripted as `aitest.RawReply` frames.
- The contexts service's path resolution.
- The rule, message, and decisions routes in the integration tier, events read from the stream.
- `mise run check`, `mise run integration` in capstone-mikoshi; capstone-data-intelligence's
  check.

**Slices**
1. **The policy primitive** in `sdk/agent` (1, 2).
2. **Stored rules** with their routes, validation, and events (3, 4).
3. **Stop and resume in the chat**: the stop, the response, always allow (5–7).
4. **The queue** (8).
5. **The bound analysis**: path resolution, the tool, the child session, the result, and the
   created event (9–12).
6. **The live tier** (13).
7. **Documentation**, and the events note on capstone-data-intelligence's branch (14).

**Out of scope**
- Any client view: the rules modal, the pending calls, `interrupt` (client tasks).
- An approver identity (v1.auth); expiry of pending calls apart from their session.
- Promoting a message already queued to `interrupt`; a tool for browsing the context tree;
  updating a rule in place.
- Rerunning a bound analysis (`standing-analyses`); graduating the loop into go-ai.
- Any change to go-ai, go-messaging, sqlate, or Torii.

**Door**

Two-way. The branches revert and each migration has its down, though the origin's down fails
while a bound analysis exists, so a revert after use deletes those first. A plain message no
longer joins a running answer, which a client sees. The new event types and origin members enter
the root's events note, which `event-relay`, `signal-flow`, and `lineage` read.

## Progress

slices 0/7 committed · standards — · spec — · editor —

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
- browser-upload: `create` also repeats a creation answered 429 or 5xx, as go-web-sdk's `Client.Create` does (no behavior asked it; flagged at the session brief).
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
- hybrid-search: a semantic ranking that can't run leaves a lexical-only answer with reason
  `no_endpoint`, `no_active_space`, `endpoint_unreachable`, `endpoint_error`, or
  `dimension_mismatch`; the embedding endpoint joins no readiness check.
- hybrid-search: any failure in the search's transaction, not only the lexical ranking, answers
  503 through `ErrRankingFailed`.
- hybrid-search: the scan settings use `set_config(..., true)` in place of `SET LOCAL`, which
  takes no parameters.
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
- context-chat: only a person's request crosses a context boundary; the model may propose a bound
  analysis, which runs only on the person's approval (`bound-analyses`). Replaces the "consider a
  context-bound sub-agent" Decision.
- context-chat: the tool permission policy (allow, deny, ask per tool and argument, with
  pre-authorized and denied target contexts) is proven in `sdk/` in `bound-analyses` and
  graduates into go-ai with the loop.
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
- analyses: each chat turn records its served model (`chat_turn.model`), which a saved answer's
  origin names; a turn from before migration 0020 falls back to the model served now.
- analyses: an extraction numbers its own handles (`h1`, `h2`, …) per chunk sent, apart from the
  session's handles; its content carries no marks.
- bound-analyses: `sdk/agent` decides every tool call by its own allow/deny/ask rules (tool, optional argument and values, effect; deny, then ask, then allow, then the tool's default), graduating into go-ai with the loop. Rejected: cedar-go, OPA, casbin (none is a Go standard, and each breaks `sdk/`'s go-ai-and-standard-library-only rule).
- bound-analyses: a call the policy marks ask commits the turn, stores the pending call, and ends the answer with `interaction_required`; one response deciding every pending call resumes the loop from the stored turns, under the lease, as a stream, and a pending call lasts as long as its session. Rejected: holding the answer open in its stream while it waits for the person.
- bound-analyses: rules are stored per context, apply down its subtree, and are edited at runtime through `/api/contexts/{id}/rules` (add and remove, never update), each edit emitting `mikoshi.chat.rule.added` or `.removed`. One recursive query over the parent chain composes the effective rules, a deny anywhere on the path winning and otherwise the nearest allow or ask. Rejected: startup configuration, a whole-list PUT, rules per session, and a global rule set.
- bound-analyses: pre-authorized and denied target contexts are allow or deny rules on the bound-analysis tool's target argument. Rejected: a table of source/target pairs.
- bound-analyses: an "always allow" in a response writes an allow rule at the session's context on the tool's permission key, and the response's one event, `mikoshi.chat.interaction.decided`, names it.
- bound-analyses: a decided call records the decision's id, time, and request id with no approver, until v1.auth supplies a subject. Rejected: a name the response supplies, and a configured operator.
- bound-analyses: an approved bound analysis runs as a child session bound to the target context with search, list, and read; an ask inside it stops the whole answer. The result is a markdown analysis placed only in the target, its origin naming the source and target contexts. Rejected: an extraction-only bound analysis, and placement in the source context.
- bound-analyses: a policy check runs again at resume, and a deny added after the stop overrides the person's approval.
- context-chat: every message goes through the session's queue. A plain message sent during an answer answers 202 and is answered when that answer settles; one sent with `interrupt` joins the answer at its next model-call boundary. While calls are pending, a plain message waits for the resumed answer, and an interrupting one denies the pending calls with its text as the note. Whether to fold the message into the work or start over is the model's choice. Rejected: 409, cancelling the call or tool in flight.
- analyses: `extract` saves without approval; its default effect is allow, and a stored rule can set it to ask.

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
- coordinator · same file, `chat-client`: the summary gains the `interaction_required` ending, the decisions route with "always allow", sending with `interrupt`, and the session read's `pending`.
- coordinator · same file, `bound-analyses`: the summary reads "origin" in place of "provenance".
- coordinator · retro topic: the chat's session create, save, unsave, and queue are state-changing public commands that emit no event, despite messaging.md's one-event rule.
