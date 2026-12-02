# goal · capstone.data-intelligence.mikoshi

- **State:** building
- **Task:** upload-types
- **Branch:** upload-types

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
29. [ ] upload-types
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

## Task brief · capstone.data-intelligence.mikoshi · upload-types

**Problem**

A browser gives some files no type, such as `.one` and `.msg`, and Mikoshi's upload handler
refuses a creation without a Content-Type, so the client can't upload them. Where a browser gives
a type, it guesses it from the extension: Chrome calls a `.heic` `image/heif`. docproc's
`route.MediaType` types content itself, but it has three faults:
- it calls every text file `text/plain`;
- it calls every HEIF file `image/heic`;
- it takes any head without a NUL byte as text.

**Behaviors**

docproc's `route` package:

1. Content with no routed signature is text when its first 4096 bytes contain no control byte
   other than tab, LF, CR, and FF, and are one of the following:
   - valid UTF-8, allowing a rune cut off at the 4096-byte boundary;
   - windows-1252, without its five undefined bytes (0x81, 0x8D, 0x8F, 0x90, 0x9D).

   Otherwise the content is unrouted. `route.At` and `route.MediaType` share the test. Content
   with a byte order mark still routes as text by its mark, ahead of the test.
2. `route.MediaType` types text content with no signature by docproc's own table of extensions:
   - `.md` and `.markdown`: `text/markdown`
   - `.csv`: `text/csv`
   - `.tsv`: `text/tab-separated-values`
   - `.html` and `.htm`: `text/html`
   - `.xml`: `application/xml`
   - `.json`: `application/json`
   - `.yaml` and `.yml`: `application/yaml`
   - `.css`: `text/css`
   - `.js` and `.mjs`: `text/javascript`
   - `.ics`: `text/calendar`
   - `.vcf`: `text/vcard`
   - any other extension: `text/plain`

   Content that isn't text is `application/octet-stream`, whatever its name.
3. `route.MediaType` types HEIF content by its major brand. Routing is unchanged.
   - `heic`, `heix`, `heim`, and `heis`: `image/heic`
   - `hevc` and `hevx`: `image/heic-sequence`
   - `heif`, `mif1`, and `miaf`: `image/heif`
   - `msf1`: `image/heif-sequence`
4. The release notes list the new types, and say that content with control bytes but no NUL byte
   is no longer text.

Mikoshi:

5. The upload handler keeps a creation with no Content-Type as `application/octet-stream`. A
   malformed Content-Type is still refused with a 415.
6. Upload completion types every upload with `route.MediaType`, using the content and name it
   already holds. The item and its `mikoshi.item.created` event carry that type. When docproc
   gives `application/octet-stream`, the item keeps the type it was created with. For example:
   - a `.one` created with no type becomes `application/onenote`;
   - a `.msg` created with no type becomes `application/vnd.ms-outlook`;
   - a `.heic` from Chrome becomes `image/heic`.
7. Some things keep their types:
   - an upload that matches an existing item returns that item unchanged;
   - records and analyses keep the types they were created with;
   - stored items aren't re-typed.
8. The root's currency and upgrade tasks also run the web client's, so the root's currency exits 0
   only when both are current.
9. The items docs say that the completion types each upload with docproc, and when the type the
   upload was created with stands.

**Test seams**

- docproc's `route` unit tests cover:
  - UTF-8, a cut rune, and windows-1252;
  - each undefined byte, and a control byte;
  - a byte order mark ahead of the test;
  - each extension in the table, and non-text content with a text extension;
  - each HEIF brand.
- Mikoshi's integration tier uploads through go-web-sdk's upload client:
  - `.one`, `.msg`, and `.heic` content created with no media type (the `.heic` has major brand
    `heic`);
  - content created as `application/octet-stream`;
  - content docproc can't type, created with a specific type, which keeps that type.
- The browser tier: a `.one` file, which Chrome gives no type, uploads from the Upload dialog and
  is placed. The fixture changes to keep a creation with no Content-Type as
  `application/octet-stream`, as go-web-sdk v0.21.0 does.
- Proof: in the integration tier, an upload created with no Content-Type gets the media type
  docproc's `route.MediaType` gives it. In the browser tier, a file the browser gives no type
  uploads.

**Slices**

1. **docproc upgrade.** Its sub-modules require the base at v0.13.0. `tools/mail` and
   `tools/onenote` take pin-project-lite 0.2.19. Done when docproc's currency reports only held
   items and its check passes.
2. **The text test** in docproc, with its release-note line. Proves behavior 1.
3. **Text types and HEIF brands** in `route.MediaType`. Proves behaviors 2 through 4.
   **Checkpoint:** SHIP tags docproc `v0.14.0`.
4. **Mikoshi upgrade**, with no replace directive. Proves behaviors 5 and 8. Done when the root's
   currency exits 0 and the check passes.
   - Go modules: docproc v0.14.0, docinfer v0.8.0, go-ai v0.7.0, and go-web-sdk v0.21.0.
   - The dev stack's Bunrei image: 0.1.1.
   - The web client: vite 8.4.1.
   - The root's currency and upgrade tasks also run the web client's.
5. **Typing at completion**, with its integration cases and the items docs. Proves behaviors 6, 7,
   and 9.
6. **The browser tier's typeless upload.** The fixture keeps a creation with no Content-Type as
   `application/octet-stream`, and a `.one` file uploads from the Upload dialog.

No screen's layout changes, so no slice names checks of overflowing captures.

**Out of scope**

- Migrating stored items typed `application/octet-stream`.
- Re-typing records and analyses.
- The root's dataset loader, which takes docproc v0.14.0 at its next currency run.
- docproc's sub-modules on v0.14.0, and their tags.
- A client change: the client already sends no Content-Type for a file with no type.

**Door**

- One-way: the docproc `v0.14.0` tag. Its stricter text test changes how `route.At` routes content
  that has control bytes but no NUL byte.
- Two-way: Mikoshi's typing at completion, its upgrades, and the browser fixture.

**Release**

- docproc `v0.14.0`

## Progress

slices 0/6 committed · standards — · spec — · editor —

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
- hybrid-search: the `search` block's tuning is startup configuration, never admin-edited.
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
- rules-client: a dialog rule keys only on a tool's permission key, one target per rule. Rejected:
  free-text values for other arguments, and several targets per rule.
- rules-client: rejected a key for the Tool rules dialog, a confirm on Remove, and a live-tier
  rules step.
- event-relay: signal-flow adds `/api/events`' scope parameters and tunes `events.max_reads`
  (64, provisional). Rejected: one endpoint per stream.
- event-relay: go-core's `event` owns the CloudEvents JSON format. Rejected: Mikoshi-local, sdk-go.
- upload-types: completion types every upload by docproc's `route.MediaType`, keeping the
  creation's type when docproc gives `application/octet-stream`. Rejected: typing only
  octet-stream uploads, or migrating.
- upload-types: docproc types text by its own extension table. Rejected:
  `mime.TypeByExtension` (host-dependent; lacks `.md`, `.csv`, `.yaml`).
- upload-types: docproc's text test (`route.At` and `route.MediaType`): the 4096-byte head is
  UTF-8 or windows-1252 with no undefined byte, and no control byte but tab, LF, CR, FF.

## Pending edits

- coordinator · context/web-client.md (backlog summary at budget), web-shell's webappgen
  findings: with base `/`, `mountClient` emits the not-found and `Mount` branches and a dead
  `strings` import; `doc.go`'s layer list lacks `client.go`; the `# Written by webappgen` header
  breaks comments.md; the browser tier's `ENTRY` and `RENDER_BLOCKING` aren't tied to Go's; the
  client builds twice in the check, again in ci.yml. go-web-sdk-template and go-web-sdk ship older `scripts/currency.sh` (no
  Dockerfile scans or HOLDS); sqlate's and go-database's are current. web-app-sdk is the first
  JavaScript library to pin Go.
- coordinator · retro topics:
  - Settle cross-repository references: lint-references can't resolve
    capstone-data-intelligence's `context/chunks.md`, so migration headers link it by GitHub URL.
  - go-database's admin `Verify` checks statements only through a `Seeder`; Mikoshi's checks
    none, so its verify route checks none (startup checks them, docs/admin.md).
  - sqlate's postgres native forms don't flag full-text search (`@@`, `ts_rank_cd`, `*_tsquery`,
    `to_tsvector`).
  - sqlate doesn't classify PostgreSQL's shutdown errors (57P01, 57P03, EOF on connect) as
    `ErrConnectionFailed`, so Mikoshi's reads answer 500, not 503, during shutdown.
  - The chat's session create, save, unsave, and queue change state but emit no event, despite messaging.md's one-event rule.
  - `domain/chat/history.go` repeats `admin/database.StateReset`'s type as a string.
  - The scratch copy of the consumer's fnox.toml that stages a second variable's key belongs in
    the repository's `.agent/state/`, not a purged session `/tmp` scratchpad, until ai-hosting's
    `hosting key issue` names the variable it writes.
- coordinator · backlog:
  - A Mikoshi reset leaves bucket objects without blob rows, beyond the orphan reclaimer; an
    `OnReset` step could clear them.
  - A cap on one history call's scan (the live tier measured 2,475 entries in 46 ms).
  - An ingest retry route (fresh idempotency ID).
  - Each repeated "always allow" of the same call adds a rule, so a context can hold duplicates;
    nothing refuses or merges them.
  - A `start_subagent` rule keeps a deleted target's id in its values (no foreign key), and the
    Tool rules dialog shows the bare id; nothing removes it.
  - The browser test `web/test/browser/rules.test.ts:927` ("the body holds both frames") failed
    on rules-client's PR CI (run 46809393260); a flake to settle.
  - capstone-bunrei moves to go-messaging/nats v0.10.1 in its next image (on v0.10.0, its durables end on a
    recreated stream; idle follows lag ~30s on v0.10.0).
- coordinator · roadmap/mikoshi-web-graduation.toml: graduate `sl-context-path` (a line breaks
  it only after a `/`, a hyphen and its next letter sharing a `nowrap` span), `sl-tool-rules` (with
  `rule-lists.ts`),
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
  drops the upload half, which scroll-regions' tests prove. narrow-layout's summary gains
  a risk: a context path that wraps at 390px still shifts the rows under it on arrival, its line
  holding one line's height while it is read.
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
- coordinator · roadmap: event-relay's `repos` and proof; signal-flow adds
  `/api/events` scopes, tunes `events.max_reads`.
- capstone-data-intelligence · dataset/dataset.json: OPORD v2's (`opord-26-03-v2.docx`)
  `contexts` names `share/operations-planning/exercise-quiet-harbor`, which `.showcase`
  `demo-load` can't resolve once the live move relocates it under `share`; name the moved path,
  or settle placement first.
- go-ai · next-minor list: `aitest.ChatReply` scripts tool calls; `ChatRequest` decodes `tools`
  and a tool message's `tool_call_id`. go-ai exports no JSON codec for `protocol.Item` (Mikoshi's
  is in `domain/chat/entities.go`), and `protocol.Usage` has no JSON tags.
- go-web-sdk · next-minor list: `EventSender` refuses sends once the stream's context ends, so
  Mikoshi writes its shutdown `error` with go-core's `sse.Encoder` after `Serve` returns; a
  final-event hook on `EventStream` would carry it.
- go-messaging · next-minor list: go-core v0.15.0, and postgres on v0.10.0; a changed
  `ack_wait` or `max_deliver` refuses startup; the outbox can't enqueue on a work queue.
- web-app-sdk · next-minor list: `Client.stream` drops a non-SSE 2xx body, such as a queued 202.
- sqlate · next-minor list: `sqltest.Recorder` gains a wait for its pending responses, which
  `domain/chat`'s tests poll.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: bunrei-dev's summary names
  consumer `mikoshi-bunrei`, secret `BUNREI_GATEWAY_TOKEN`, `stack:reset`, `ingest:live`,
  `dataset`, and `dataset:live`; proof "After `stack:up`, …".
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
- coordinator · roadmap: upload-types' `repos` gains docproc; summary and proof: completion types
  every upload by `route.MediaType`, proven in the integration tier.
- capstone-data-intelligence · dataset loader: docproc v0.14.0.
