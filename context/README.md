# capstone-mikoshi context

Mikoshi (神輿, the portable shrine that carries a kami) is capstone.data-intelligence's knowledge
service, the authoritative store people work in: a hierarchy of data contexts over files,
records, and analyses, with hybrid search, a chat whose tools see only the selected context,
standing analyses, lineage, and a live view of every signal crossing the architecture.

It is generated from go-web-sdk-template. Its goal, `capstone.data-intelligence.mikoshi`, lives in the coordinator's
roadmap; its record is [`goals/capstone.data-intelligence.mikoshi.md`](goals/capstone.data-intelligence.mikoshi.md). The capstone's
architecture and scope are `standards-lab/context/data-intelligence.md`, and its design detail
`standards-lab/docs/data-intelligence.md`.

The spike-html-apps repositories (`~/experiments/spike-html-apps`, `-components`, `-foundation`,
`-noctis`, `-sdk`, `-tooling`) are read-only references for the web shell; the design follows
the capstone's domain, not theirs.

## Capability map

- **Context usage** (planned): `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **Narrow layout** (planned): `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **Agent prompt** (planned): `agent-prompt` adds the stored system prompt override; `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **Standing analyses** (planned): `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **Lineage** (planned): `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **Context activity** (planned): `context-activity` adds the context view's activity log and the relay's `context` scope; `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **The web boundary** (built): the browser client in [`web/`](../web/README.md), which the binary embeds and serves at `/` (`internal/app/client.go`), its `src/` layers held to one import direction by its lint.
- **The client's design** (built): the client's two viewport-filling panes, the side pane collapsing on `t`, its route table, the selected context every view reads from the URL, a placeholder per unfilled view, and the screenshot review ([Client](../docs/client.md)).
- **The context workspace** (built): the side pane browses the context tree and creates, renames, moves, and deletes contexts; a context's view lists its covered items; the header's Upload dialog uploads files, resumable after a reload; an item's view shows its content and an analysis's origin, retries its ingest, and deletes it ([Client](../docs/client.md#the-context-tree)).
- **The chat client** (built): a context's chat views list and start sessions, stream answers with linked citations, take decisions, switch agents, save sessions and answers, and show the answer's state ([Client](../docs/client.md#the-chat-views)).
- **The tool-rules dialog** (built): from the side pane, the dialog lists a context's own and inherited tool rules, removes its own, and adds one by tool and effect ([Client](../docs/client.md#the-tool-rules-dialog)).
- **Signal-flow view** (built): `/signals` (key `f`) times an ingest job in seven lanes and shows queue and retry pressure; a file's item view shows its ingest stages ([Client](../docs/client.md#the-signal-flow-view)).
- **Search in the client** (built): the header's search field searches the selected context under filters ([Client](../docs/client.md#the-search-view)).
- **The client's live tier** (built): `mise -C web run live` walks the demo through the client against a running Mikoshi ([README](../web/README.md#the-live-tier)).
- **Database** (built): PostgreSQL 19 with pgvector, which startup opens, migrates, and checks every registered statement against (`internal/app/infrastructure.go`, `internal/app/admin.go`); [`data/migrations`](../data/migrations) holds its schema's migrations ([Stack](../docs/stack.md)).
- **Context tree** (built): the `domain/contexts` package serves explicit and query contexts under `/api/contexts`, resolves a context to its subtree and a path of names to its context, and reads its ancestors at `/api/contexts/{id}/path` ([Contexts](../docs/contexts.md)).
- **Items** (built): the `domain/items` package creates file items from resumable uploads under `/api/uploads` and records under `/api/items`, over content-keyed blobs, deletes items, serves their bytes, places items in explicit contexts by reference, and pages the items a context covers ([Items](../docs/items.md)).
- **Batch commit** (built): the `domain/ingest` package submits each new content to Bunrei, again on retry, follows each job on Mikoshi's `MIKOSHI_WORK` work queue, handing off exhausted follows, commits each batch's chunks and embeddings, tallies them against the job's manifest, and records each content's ingest state ([Ingest](../docs/ingest.md)).
- **Hybrid search** (built): the `domain/search` package ranks a context's in-scope chunks lexically and by nearest neighbour in the active embedding space, fuses them by reciprocal rank fusion, and serves the hits under `/api/contexts/{id}/search` ([Search](../docs/search.md)).
- **Object storage** (built): an S3 bucket, SeaweedFS locally, opened through go-storage's `s3` provider as the composition root's `storage` node; `domain/items` keeps its blobs there at `sha256/<hex>` (`internal/app/infrastructure.go`, [Stack](../docs/stack.md)).
- **Reclamation** (built): go-database's sweeper, a composition root reactor, runs the upload and blob reclaimers and go-messaging's outbox and inbox retentions on the `sweep` block's schedules (`internal/app/reactors.go`, [Items](../docs/items.md#reclamation), [Stack](../docs/stack.md#messaging)).
- **Database administration** (built): the `admin/database` package serves go-database's admin operations at `/admin/database`, among them the reset to the `empty` seed state, which emits `mikoshi.database.reset` ([Admin](../docs/admin.md)).
- **Chat** (built): the `domain/chat` package serves a context's chat sessions under `/api/contexts/{id}/sessions` and answers a person's messages, plain or interrupting, as an SSE stream through `sdk/agent`'s agent loop, its tools bound to the session's context, emitting `mikoshi.chat.turn.committed` per model call ([Chat](../docs/chat.md)).
- **Tool policy and approval** (built): `sdk/agent` checks every tool call against allow, deny, or ask rules and stops and resumes an answer on a person's decisions; the `domain/chat` package lists the tools at `/api/tools`, stores tool rules per context under `/api/contexts/{id}/rules`, and takes decisions at `/api/contexts/{id}/sessions/{session}/decisions`, emitting an event for each rule and decision ([Chat](../docs/chat.md#tool-rules)).
- **Analyses as items** (built): the `domain/items` package creates analysis items, each with its origin, placed in an explicit context; the `domain/chat` package saves as analyses a turn's answer, under `/api/contexts/{id}/sessions/{session}/analyses`, the `extract` tool's JSON, and the `save_analysis` tool's Markdown ([Items](../docs/items.md#analyses), [Chat](../docs/chat.md#saving-an-answer)).
- **Bound analyses** (built): the `start_subagent` tool runs an analysis of another context, on a person's or a rule's approval, in a child session over it, and saves its markdown answer in the target ([Chat](../docs/chat.md#sub-agents), [Items](../docs/items.md#analyses)).
- **Sub-agent orchestration** (built): `sdk/agent` runs a tool's work as a background task whose result joins the next model call; the `domain/chat` package runs up to `agent.max_subagents` sub-agents of an answer beside the main agent, which relays to, resumes, and stops them, and streams their events tagged by `agent` ([Chat](../docs/chat.md#sub-agents), [Items](../docs/items.md#analyses)).
- **Events** (built): the contexts, items, chat, and ingest domains emit their commands' events through go-messaging's outbox, and its relay publishes them to the `MIKOSHI` NATS JetStream stream, each stamped with `layer` and a correlation id; Mikoshi's consumers bind again when `MIKOSHI` is recreated (`internal/app/reactors.go`, [Stack](../docs/stack.md#messaging), [Contexts](../docs/contexts.md#events), [Items](../docs/items.md#events), [Chat](../docs/chat.md#rule-and-decision-events), [Ingest](../docs/ingest.md#events)).
- **Event relay** (built): the `domain/events` package serves `GET /api/events`: `MIKOSHI` merged by time with Mikoshi's Bunrei jobs, as server-sent CloudEvents JSON, filtered by `type`, narrowed to an item by `item`, from the end with `start=end`, under a cursor a recreated stream refuses ([Events](../docs/events.md)).
