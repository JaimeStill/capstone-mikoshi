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
23. [x] scroll-regions
24. [x] search-client
25. [x] bunrei-dev
26. [ ] rules-client
27. [ ] relay-race
28. [ ] event-relay
29. [ ] signal-flow
30. [ ] chat-usage
31. [ ] narrow-layout
32. [ ] agent-prompt
33. [ ] pgvector-types
34. [ ] space-switch
35. [ ] standing-analyses
36. [ ] lineage
37. [ ] admin-overlay
38. [ ] foundation-notes

## Task brief · capstone.data-intelligence.mikoshi · bunrei-dev

**Problem**

Mikoshi's dev stack runs PostgreSQL, SeaweedFS, and NATS but no Bunrei. A `mise run serve` Mikoshi
therefore ingests nothing unless Bunrei runs from another repository's stack, and every item reads
`ingest: pending`. Bunrei now publishes an image, so the dev stack can run it with no source build.
Mikoshi's container tasks are still named `db:`, though the stack now runs more than a database.
Nothing scripts the proof: confirming that ingest works takes a hand-made item and polling.
Mikoshi's dev stack also can't stage the demo dataset. Its context tree is built by
capstone-data-intelligence's `dataset` commands, whose default Mikoshi is moving to the root
stack's, so a developer has to point them at `serve` by hand.

**Behaviors**

1. Mikoshi's container tasks form the `stack:` group: `stack:up`, `stack:down`, and `stack:reset`
   replace `db:up`, `db:down`, and `db:reset`. No `db:` task or alias remains, and every document
   in the repository uses the new names.
2. `stack:up` builds and starts PostgreSQL, SeaweedFS, NATS, and Bunrei, and waits until all four
   are healthy.
   - Bunrei comes from `ghcr.io/jaimestill/capstone-bunrei` and compiles nothing. Its build's
     `FROM` pins tag `0.1.0`, the only place that pin lives.
   - Bunrei starts once the other three are healthy. It reports healthy while `/readyz` answers 200.
   - It is published on `127.0.0.1:${BUNREI_PORT:-8082}`.
3. Bunrei runs on Mikoshi's own servers:
   - NATS, for its job stream and work queue;
   - SeaweedFS, under the published development credentials, in its bucket `bunrei`, which Bunrei
     creates;
   - PostgreSQL, in database `bunrei` as role `bunrei` (password `bunrei`, not a superuser).

   Its work directory lives on its own named volume. `stack:down` keeps that volume, and
   `stack:reset` drops it.
4. On an empty data volume, the dev stack's PostgreSQL creates role and database `bunrei`. Mikoshi
   keeps `app`. The PostgreSQL that the integration and image tiers start creates neither. A dev
   stack with existing volumes takes one `stack:reset`, and the stack doc says so.
5. The key:
   - Mikoshi's encrypted secrets hold `BUNREI_GATEWAY_TOKEN`: the bulk Torii key issued to
     consumer `mikoshi-bunrei`, with a description in the convention's form.
   - Only `stack:up` is granted it, and the stack hands it to Bunrei as `AI_GATEWAY_TOKEN`.
   - Mikoshi's own `AI_GATEWAY_TOKEN` and the tasks it is granted to are unchanged.
   - Without a key that decrypts, Bunrei fails its startup and `stack:up` reports the failure. The
     secrets doc says how to supply a key of your own.
6. Under the local overlay, ingest is on: Bunrei's base URL is `http://127.0.0.1:8082/api` and its
   job stream is on `nats://127.0.0.1:4228`.
7. The integration tier's local-overlay lifecycle case passes with ingest on, against the
   harness's fake Bunrei. An empty `MIKOSHI_BUNREI_BASE_URL` doesn't clear the overlay's URL. The
   integration and image tiers never start Bunrei.
8. `mise run currency` reports Bunrei's pin against GHCR's tags, and `mise run upgrade` moves it,
   with no change to the currency script.
9. After `stack:reset` and then `stack:up`, an item created on a `mise run serve` Mikoshi ends its
   ingest `completed`.
10. The docs follow:
    - The stack doc describes Bunrei in the stack: its port, its database, the key, and the
      one-time reset.
    - The ingest doc's live test names the dev stack's Bunrei (`http://127.0.0.1:8082/api`, NATS
      `nats://127.0.0.1:4228`).
    - The live-test helpers' comment gives the dev stack's NATS as its example.
    - The secrets doc gains `BUNREI_GATEWAY_TOKEN`'s row.
11. `mise run ingest:live` proves ingest against the running dev stack and `serve`, starting
    neither. It fails naming `mise run stack:up` unless Bunrei's `/readyz` at `BUNREI_URL`
    (`http://127.0.0.1:8082`) answers 200, and naming `mise run serve` unless Mikoshi's at
    `MIKOSHI_URL` (`http://127.0.0.1:8080`) answers. It creates a record unique to the run, polls
    every `INGEST_POLL` (5) seconds for up to `INGEST_TIMEOUT` (300) until the ingest leaves
    `pending` and `running`, prints each change, passes only on `completed` ("ingest-live:
    passed, item <id> ingested through <BUNREI_URL>"), else fails naming the state or the
    timeout, and deletes the item either way. The check never runs it; the ingest doc describes
    it.
12. `mise run dataset -- <group> <verb> [args...]` runs the root's dataset command in the
    capstone-data-intelligence checkout beside this repository (or at `CAPSTONE_ROOT`), under its
    mise tools, against `MIKOSHI_URL` (`http://127.0.0.1:8080` unless set). With no checkout it
    fails naming the path and `CAPSTONE_ROOT`; with no arguments it lists the commands. After
    `stack:up` and `serve`, `tree load` creates the contexts, a second creates none, `tree reset`
    removes the three top-level contexts, and `source fetch` fills the cache the web live tier
    reads.
13. `mise run dataset:live` runs the root's `dataset:live` with behavior 12's defaults, passes
    against `stack:up` and `serve`, and leaves the tree loaded. The check never runs it.
14. The stack doc describes staging the dataset (checkout, `CAPSTONE_ROOT`, `MIKOSHI_URL`,
    `source fetch`, `dataset:live`'s reset of `tour`, `share`, and `views`, items arriving with
    `.showcase` `demo-load`); the web README's live-tier recipe runs `mise run dataset -- tree
    load`.

**Test seams**

- The compose stack through `stack:up`, and Bunrei's `/readyz`.
- The integration tier's lifecycle case, with the fake Bunrei.
- An item's ingest state through Mikoshi's items API (the live proof).
- The check's secrets lint, and `mise run currency`.
- `mise run ingest:live` against the running dev stack and `serve`.
- `mise run dataset` and `mise run dataset:live` against the running dev stack and `serve`.

**Slices**

1. The rename: `db:*` becomes `stack:*` in the tasks and in every document that names them. The
   check passes, and `stack:up`, `stack:down`, and `stack:reset` run the stack as `db:*` did.
2. The key:
   - BUILD escalates to the architect, who issues `mikoshi-bunrei` (bulk) with `hosting key issue`
     into a scratch copy of Mikoshi's encrypted secrets file, which carries the same recipients.
     The architect then commits ai-hosting's key list and renders the gateway on gb10-2.
   - The implementer moves the ciphertext into Mikoshi's secrets as `BUNREI_GATEWAY_TOKEN`, with
     its description, and adds the secrets doc's row.

   The check passes, and a model listing with the key answers 200.
3. Bunrei in the stack:
   - the init script on the dev PostgreSQL only;
   - Bunrei's service, its build pinning the image, its settings, health check, port, volume, and
     key grant;
   - the local overlay turning ingest on;
   - the lifecycle case against the fake Bunrei;
   - the stack, ingest, and live-test docs.

   The check and `mise run integration` pass. After `stack:reset` and `stack:up`, behavior 9 holds.
4. `ingest:live` and the ingest doc (behavior 11). Done when it passes against `stack:up` and
   `serve`, fails naming `mise run serve` without one, and leaves no item behind.
5. `dataset` and `dataset:live`, the stack doc, and the web README (behaviors 12–14). Done when
   `tree load` reports 18 created then 18 exist, `dataset:live` passes, and a missing
   `CAPSTONE_ROOT` path fails naming it.

**Out of scope**

- The root stack, and its notes and tasks (Pending edits).
- Mikoshi's interactive key, and an ai-hosting option for naming the secret a key is written under.
- Running Mikoshi itself in its dev stack.
- arm64, and Bunrei's own dev stack.
- Loading the dataset's files, records, and references (`.showcase` `demo-load`); a copy of the
  root's dataset tooling in Mikoshi; a Mikoshi-side file cache.

**Door**

Two-way. The `mikoshi-bunrei` key-list entry can be revoked, and no tag is pushed.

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
- signal-flow settles the activity log's design.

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
  - A key issued for a second variable is staged in a scratch copy of the consumer's fnox.toml:
    stage it under the repository's `.agent/state/`, not a session's `/tmp` scratchpad, which is
    purged (until ai-hosting's `hosting key issue` names the variable it writes).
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
  field on open. `sl-filter-editor` graduates with search-client's `optional`, `unique`, time
  type (with `local-time.ts`), per-field operators, and value lists. `SearchMatch` lacks a source
  kind and a score; `sl-search-results` marks the whole query as one phrase, not each word.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: scroll-regions' summary gains
  the global Upload dialog; search-client's loses it, says "filters" for "facets", and its proof
  drops the upload half, which scroll-regions' upload tests prove. narrow-layout's summary gains
  a risk: a context path that wraps at 390px still shifts the rows under it once it arrives, as
  its line holds only one line's height while it is read.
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
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: bunrei-dev's summary names
  consumer `mikoshi-bunrei`, secret `BUNREI_GATEWAY_TOKEN`, `stack:reset`; proof "After
  `stack:up`, …".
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
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: bunrei-dev's summary also names
  `ingest:live`, `dataset`, and `dataset:live`.
