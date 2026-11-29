# capstone-mikoshi context

Mikoshi (神輿, the portable shrine that carries a kami) is capstone.data-intelligence's knowledge
service, the authoritative store people work in: a hierarchy of data contexts over files,
records, and analyses, with hybrid search, a chat whose tools see only the selected context,
standing analyses, lineage, and a live view of every signal crossing the architecture.

It is generated from go-web-sdk-template. Its goal, `capstone.data-intelligence.mikoshi`, lives in the coordinator's
roadmap, and its record is [`goals/capstone.data-intelligence.mikoshi.md`](goals/capstone.data-intelligence.mikoshi.md). The capstone's
architecture and scope are `standards-lab/context/data-intelligence.md`, and its design detail
`standards-lab/docs/data-intelligence.md`.

The spike-html-apps repositories (`~/experiments/spike-html-apps`, `-components`, `-foundation`,
`-noctis`, `-sdk`, `-tooling`) are read-only references for the web shell; the design follows
the capstone's domain, not theirs.

## Capability map

- **Batch commit** (planned): `ingest` commits chunks and their embeddings into the records **Database** holds; the `capstone.data-intelligence.mikoshi` goal, `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **Agent tools and prompt** (planned): `context-history` (done) adds the `history` tool, which reads a context's events from the `MIKOSHI` stream, and `agent-prompt` (planned) adds the stored system prompt override; the `capstone.data-intelligence.mikoshi` goal, `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **Standing analyses** (planned): the `capstone.data-intelligence.mikoshi` goal, `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **Lineage** (planned): the `capstone.data-intelligence.mikoshi` goal, `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **Signal-flow view** (planned): the `capstone.data-intelligence.mikoshi` goal, `standards-lab/roadmap/capstone.data-intelligence.mikoshi.toml`.
- **The web boundary** (built): the browser client in [`web/`](../web/README.md), which the binary embeds and serves at `/` (`internal/app/client.go`), its `src/` layers held to one import direction by its lint.
- **Database** (built): PostgreSQL 19 with pgvector, which the composition root opens and migrates at startup and then checks every registered statement against (`internal/app/infrastructure.go`, `internal/app/admin.go`); the migrations in [`data/migrations`](../data/migrations) create the chunks contract's records, set A's embedding space, ID 1, the context table, and the upload, blob, item, reference, and analysis tables, and [Stack](../docs/stack.md) names the packages that may use pgvector and how sqlint holds each statement file to its tier.
- **Context tree** (built): the `domain/contexts` package serves explicit and query contexts under `/api/contexts` and resolves a context to its subtree and a path of names to its context ([Contexts](../docs/contexts.md)).
- **Items** (built): the `domain/items` package creates file items from completed resumable uploads under `/api/uploads` (`domain/uploads` keeps the uploads in PostgreSQL) and records under `/api/items`, over content-keyed blobs, deletes items, places them in explicit contexts by reference, and pages the items a context covers ([Items](../docs/items.md)).
- **Hybrid search** (built): the `domain/search` package ranks a context's in-scope chunks lexically and by nearest neighbour in the active embedding space, embedding the query through go-ai, fuses the rankings by reciprocal rank fusion, and serves the hits under `/api/contexts/{id}/search` ([Search](../docs/search.md)).
- **Object storage** (built): an S3 bucket through go-storage's `s3` provider, SeaweedFS locally, which the composition root opens as the `storage` node and hands the items domain for its blobs at `sha256/<hex>` (`internal/app/infrastructure.go`, [Stack](../docs/stack.md)).
- **Reclamation** (built): go-database's sweeper, a reactor of the composition root, runs the `expired_uploads`, `pending_blobs`, and `orphan_blobs` reclaimers and go-messaging's `outbox_messages` and `inbox_messages` retentions on the schedules the `sweep` configuration block sets (`internal/app/reactors.go`, [Items](../docs/items.md#reclamation), [Stack](../docs/stack.md#messaging)).
- **Database administration** (built): the `admin/database` package serves go-database's admin operations at `/admin/database`, among them the reset to the `empty` seed state, which emits `mikoshi.database.reset` ([Admin](../docs/admin.md)).
- **Chat** (built): the `domain/chat` package serves a context's chat sessions under `/api/contexts/{id}/sessions` and answers a person's messages, plain or interrupting, as an SSE stream through the agent loop in `sdk/agent`, its search, list, read, history, extract, start_subagent, relay_to_subagent, and stop_subagent tools bound to the session's context, emitting `mikoshi.chat.turn.committed` per model call ([Chat](../docs/chat.md)).
- **Tool policy and approval** (built): `sdk/agent` checks every tool call against a policy, allow, deny, or ask, and stops and resumes an answer on a person's decisions; the `domain/chat` package stores tool rules on the context tree under `/api/contexts/{id}/rules`, stops an answer with `interaction_required`, and resumes it through `/api/contexts/{id}/sessions/{session}/decisions`, emitting `mikoshi.chat.rule.added`, `mikoshi.chat.rule.removed`, and `mikoshi.chat.interaction.decided` ([Chat](../docs/chat.md#tool-rules)).
- **Analyses as items** (built): the `domain/items` package creates analysis items, each with its origin, placed in an explicit context; the `domain/chat` package saves a turn's answer as one under `/api/contexts/{id}/sessions/{session}/analyses` and saves the `extract` tool's JSON, held to the schema the model was given, as one ([Items](../docs/items.md#analyses), [Chat](../docs/chat.md#saving-an-answer)).
- **Bound analyses** (built): the `start_subagent` tool proposes an analysis of another context, named by id or by path, which runs only on a person's approval or a rule's, in a sub-agent's child session over that context; its markdown answer is saved in the target, its origin naming both contexts and the approval ([Chat](../docs/chat.md#sub-agents), [Items](../docs/items.md#analyses)).
- **Sub-agent orchestration** (built): `sdk/agent` runs a tool's work as a background task whose result joins the next model call's input; the `domain/chat` package runs up to `agent.max_subagents` sub-agents of an answer at once while the main agent goes on, routes a message's `to` to one, lets the main agent relay to, resume, and stop them, pauses one alone at an ask, and streams their events tagged by `agent`, a resumed answer's origin naming the analysis it `continues` ([Chat](../docs/chat.md#sub-agents), [Items](../docs/items.md#analyses)).
- **Events** (built): the contexts, items, and chat domains emit their commands' events through go-messaging's outbox, and the relay publishes them to the `MIKOSHI` NATS JetStream stream the broker node owns, each stamped with `layer` and the `correlation` package's `correlationid` (`internal/app/reactors.go`, [Stack](../docs/stack.md#messaging), [Contexts](../docs/contexts.md#events), [Items](../docs/items.md#events), [Chat](../docs/chat.md#rule-and-decision-events)).
