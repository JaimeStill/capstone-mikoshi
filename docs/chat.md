# Chat

The chat answers a person's questions about one context. A person opens a session under a
context and sends it messages; an agent answers each through a tool-calling loop whose tools see
only that context, streaming its answer back as server-sent events and citing the passages it
used. The chat domain, [`domain/chat`](../domain/chat/doc.go), stores the sessions, binds the
tools, runs the answers, and serves them under `/api/contexts/{id}/sessions`. The agent loop it
runs lives in [`sdk/agent`](../sdk/agent/doc.go).

## The agent loop

`sdk/agent` is an agent loop over [go-ai](https://github.com/standards-lab/go-ai)'s model
client. Given a session's items, a system prompt, and tools, it streams a model call through
go-ai's `GenerateStream`, folds the stream with go-ai's `Accumulator`, runs the tools the model
calls, appends their outputs, and calls the model again, until the model answers without
calling a tool. A call to an unknown tool, or with arguments that are not a JSON object of the
tool's parameters, is not an error of the answer: the loop sends the model an error as that
call's output, `{"error": "..."}`, and goes on, as it does for an error a tool returns. An
answer whose last allowed model call still calls tools ends with an error. The loop's caller
watches the stream, each tool call and result, and each completed model call, and can add items,
such as queued messages, ahead of each call.

The package declares the session store interface, `Store`, that the chat domain implements over
PostgreSQL, and the tool contract, `Tool`, that the chat's tools fill. It imports go-ai and the
standard library alone, so it can graduate into go-ai as its agent loop; go-ai has the model
client, tools, and stream folding, but no loop. The `sdk/` boundary and who may import from it
are in [Stack](stack.md#the-sdk-boundary).

## Sessions

A session belongs to one context and holds its turns in order, one per committed model call.
A turn holds the call's items as one JSON array in the shape of Open Responses' items: the
person's messages added ahead of the call, the call's output, and its tools' outputs. Every
state is in PostgreSQL ([`0015_chat_session`](../data/migrations/0015_chat_session.up.sql),
[`0016_chat_turn`](../data/migrations/0016_chat_turn.up.sql),
[`0017_chat_queued_message`](../data/migrations/0017_chat_queued_message.up.sql)), so any
replica serves any session, and a client never resends the transcript. Each turn also records
its served model, the one its [turn event](#the-turn-event) names
([`0020_chat_turn_model`](../data/migrations/0020_chat_turn_model.up.sql)); a turn appended before
that column has none.

A session is deleted, with its turns and its queued messages, when its context is deleted,
directly or with the subtree above it, by cascade. Nothing deletes a session by request.

A session's last activity is its creation, a person's message reaching it, or a committed model
call, whichever came last, and it is idle from then. The `sessions` reclaimer on go-database's sweeper deletes the
sessions idle longer than its `age`, longest idle first, skipping a saved session and one under
a lease that has not expired ([`reclaim_idle.sql`](../domain/chat/statements/reclaim_idle.sql)).
Saving a session exempts it until it is unsaved; saving changes no activity.

| Reclaimer | Owner | What it removes | Defaults |
|-----------|-------|-----------------|----------|
| `sessions` | `chat.Service.Reclaimer` | Sessions idle past `age`, neither saved nor leased, with their turns and queued messages | `interval` 15m, `budget` 100, `age` 720h |

It runs as the items domain's reclaimers do, under its own advisory lock and the quiesce gate
([Items](items.md#reclamation)), and takes the sweep block's overrides,
`MIKOSHI_SWEEP_SESSIONS_INTERVAL`, `MIKOSHI_SWEEP_SESSIONS_BUDGET`, and
`MIKOSHI_SWEEP_SESSIONS_AGE`.

### The lease

An answer holds its session's lease, which the session's row records as a holder minted per
answer and an expiry. A message takes the lease when no lease holds the session or the lease has
expired. The holder renews it, to `lease` from now, ahead of each model call, and releases it
when the answer ends, even when its request has ended. A replica that dies holding a lease
leaves it to expire, and the session's next message takes it then. An answer whose renewal finds
another holder ends with `lease_lost`.

## The HTTP API

The routes mount under `/api`, beside the contexts routes. Every refusal is a problem response.

| Method | Path | What it does |
|--------|------|--------------|
| `POST` | `/api/contexts/{id}/sessions` | Create a session under the context, with no body; 201 with the session and its `Location` |
| `GET` | `/api/contexts/{id}/sessions` | One page of the context's sessions, newest first |
| `GET` | `/api/contexts/{id}/sessions/{session}` | The session with its turns, oldest first, and its queued messages the answer holding its lease has not taken |
| `PUT` | `/api/contexts/{id}/sessions/{session}/saved` | Save the session; 204 |
| `DELETE` | `/api/contexts/{id}/sessions/{session}/saved` | Unsave the session; 204 |
| `POST` | `/api/contexts/{id}/sessions/{session}/messages` | Send a message, `{"text": "..."}`; 200 with the answer's event stream, or 202 while another answer holds the session |
| `POST` | `/api/contexts/{id}/sessions/{session}/analyses` | Save a turn's answer as an analysis item, `{"seq", "name"}`; 201 with the item and its `Location`, `/api/items/{id}` |

A session reads as `{"id", "context_id", "saved", "created_at", "active_at"}`; the read of one
session adds `turns`, each `{"seq", "items", "created_at"}`, and `queued`, each queued message
`{"id", "text", "queued_at"}`. The page of sessions takes a cursor and a size as the other
collection reads do, and no `sort` or `filter`.

The routes refuse with:

- 400: a malformed id or body; an empty or blank message; a `sort` or `filter` on the read of
  sessions, or a cursor it did not issue; a saved answer's `seq` below 1, or a turn with no
  answer text.
- 404: an unknown context; an unknown session, or a session of another context; a turn the
  session does not hold.
- 503: no agent is configured (`agent.base_url` is empty), on the message route only; the
  database is unreachable.

## Messages and the queue

A message to a session with no live lease takes the lease and answers 200 with the answer's
event stream. While another request's answer holds the lease, the message is queued on the
session and the route answers 202 with the queued message, `{"id", "text", "queued_at"}`.

The lease holder takes the queued messages, in the order they arrived, ahead of each model call,
in the transaction that renews the lease, marking each with its holder so the session read
leaves it out while that holder holds the lease. It adds them to the call's input after the
previous call's tool outputs, announces each on its stream with a `message_started` that carries
the id the 202 returned, and stores them in that call's turn. A message leaves the queue only in
the transaction that appends the turn holding it, which renews the lease first, so a holder that
has lost its lease appends nothing and no message is delivered twice on any replica. When a call
answers with no tool calls, the holder reads the queue once more in the transaction that would
release the lease. Messages queued meanwhile start the next turn on the same stream, its calls
numbered from 1 again under a fresh `agent.max_calls`; an empty queue releases the lease, and
`done` follows. Queuing a message locks the session's row first, so a message sent as an answer
ends is either taken by that answer or finds the lease released and takes it itself.

An answer that ends with `error`, or whose stream drops, releases the lease and leaves the queue
in place. The messages a cancelled or failed call took, the request's own among them, are in no
turn and still queued, ahead of any sent later. A queued message whose stream is gone waits for
the session's next message, whose answer takes it ahead of its own and announces it again with
`message_started`.

## The stream's events

The message route's 200 is a `text/event-stream`, each event named by its type with one JSON
object as its data, in this order:

| Event | Data | When |
|-------|------|------|
| `message_started` | `{"id", "text"}` | A person's message the answer takes, the request's own among them, before the model call it is added to |
| `text_delta` | `{"delta"}` | Text the model's answer appends |
| `tool_call` | `{"call_id", "name", "arguments"}` | A tool call, its arguments the JSON text the model wrote, before the tool runs |
| `tool_result` | `{"call_id", "name", "output"}` | The call's output, the tool's JSON or `{"error": "..."}` |
| `turn_committed` | `{"call", "citations"}` | The model call's turn appended, its place in the answer from 1, and its citations ([Citations](#citations)) |
| `done` | `{}` | The answer ended with a model call that called no tools, and no message is queued |
| `error` | `{"reason", "message"}` | The answer ended otherwise |

Text deltas, tool calls, and tool results repeat for each model call, each call ending with its
`turn_committed`, and `done` or `error` comes last. An `error` names one reason:

| Reason | When |
|--------|------|
| `max_calls` | The answer made `agent.max_calls` model calls, and the last still called tools |
| `model_error` | A model call failed |
| `lease_lost` | Another answer took the session's lease after this one's expired |
| `shutdown` | The service is shutting down |
| `internal` | The session could not be read or written |

A client that disconnects ends the answer: its model call is cancelled, it appends no turn and
emits no event, the lease is released, and nothing more is written. At shutdown the model call is
cancelled the same way, the stream ends with an `error` of reason `shutdown`, and the handler
returns within the drain. The turns committed before either stand, with their events.

## Citations

Each search hit and each read chunk in a tool's output carries a handle, `h` and a number,
numbered past the highest handle the session already holds, so a handle is unique within the
session. The default system prompt tells the model to cite a passage by writing its handle in
square brackets after the statement it supports, `[h3]`, or `[h3, h5]` for several.

A turn's citations are the handles its answer text cites, in the order it first cites them,
each `{"handle", "occurrences"}`, the occurrences those of the hit or the chunk the handle was
returned for: the item, the source kind, the chunk's key, and the span, as
[search's hits](search.md#hits) carry them. The handles are resolved from the session's stored
turns, so any replica resolves them, and a handle no tool in the session returned is dropped.

## Saving an answer

`POST .../sessions/{session}/analyses` saves the answer of the turn numbered `seq` as an
analysis item ([Items](items.md#analyses)). Its content is the turn's answer text byte for byte,
`[hN]` marks as written, with media type `text/markdown; charset=utf-8`. It is named `name`, or
`answer-<seq>.md` when `name` is empty. Its origin is the context, the session, the turn's
number, the turn's served model (for a turn that records none, the model the endpoint serves
`agent.model` as now), the agent's system prompt, the person's messages the answer answered, and the turn's
citations. The messages are those in the session's turns after the last earlier turn that called
no tools, through this turn, in order, so queued messages the answer took count. The citations
are resolved as the turn's `turn_committed`'s were, so a client resolves the answer's marks from
the origin alone. Saving reads the session without writing to it: its saved flag and its last
activity, and so its expiry, are unchanged.

## The tools

Each session's agent has four tools, bound to the session's context, none needing approval:

- **`search`** runs [search](search.md) over the context, with the query, an optional size, and
  optional facets, the item facets and the source facet search takes. Its output is the hits,
  each with its handle, its text, and its occurrences.
- **`list`** pages the items the context covers
  ([Items](items.md#reads-references-and-covered-items)), in creation order, with an optional
  cursor and size, the size bounded by the `reads` block.
- **`read`** returns one covered item's metadata and its chunk texts in chunk order, each chunk
  with its handle, source kind, key, and span. The text stops at `agent.read_text_cap` bytes, and
  the output then says so and how many chunks it shows.
- **`extract`** saves structured data from covered items as an analysis
  ([Extraction](#extraction)), with a `name`, an `instruction`, a JSON `schema`, and `item_ids`.
  Its output is `{"item_id", "content"}`, the new item's id and its JSON, adding `truncated` and
  a `note` when the text stopped at the cap.

A tool refuses an argument it does not take, a missing or malformed one, a cursor its list did
not return, and an item the context does not cover, with an error output the model reads. Only
`ingest` writes chunks, so until it runs an item has none: search finds nothing, and read returns
the item's metadata with no chunks.

## Extraction

An extraction reads the chunk texts of the items `item_ids` names, in the order given, each
item's in chunk order and each item once, at most `agent.extract_text_cap` bytes in all. It
calls the model once, apart from the session's turns, with the texts and the instruction, its
output held to the schema by go-ai's strict structured output (a JSON Schema format named
`extraction`). Output that decodes as a JSON object is saved at once as an `application/json`
analysis named `name`, with no approval, and stands whatever becomes of the answer, even when the
answer is cancelled after it. Its origin is the context, the session, the instruction, the
schema, the served model, and one citation per chunk sent, with handles `h1`, `h2`, and on,
numbered within the extraction, not the session.

`extract` refuses an item the context does not cover, an item with no chunks, a malformed
argument, and a schema that is not a JSON object whose `type` is `object`, saving nothing and
calling no model. Output that is not a JSON object saves nothing. Each refusal is an error output the
model reads.

## The turn event

Each committed model call emits one `mikoshi.chat.turn.committed` through the outbox, in the
transaction that appends its turn ([`domain/chat/messaging.go`](../domain/chat/messaging.go)), so
a cancelled or failed call emits none, and an answer that fails after some of its calls has
emitted theirs. Its subject is the session's context's id, and it carries the attributes and
extensions [Stack](stack.md#messaging) lists.

| Field | Value |
|-------|-------|
| `session_id` | The session's id |
| `took_ms` | How long the model call took, in milliseconds |
| `usage` | `{"input_tokens", "output_tokens", "total_tokens", "cached_tokens", "reasoning_tokens"}` |
| `model` | The served model: the `root` of the endpoint's `/v1/models` entry for `agent.model`, such as `openai/gpt-oss-120b` behind Torii's `agent` alias; the name the response reports when the entry has none |
| `tool_calls` | The name of each tool the call called, in call order |
| `citations` | The turn's citations, as its `turn_committed` carries them |
| `text` | The call's answer text, cut at a character boundary to `agent.event_text_cap` bytes |
| `truncated` | Whether `text` was cut |

## Configuration

The `agent` block configures the OpenAI-compatible endpoint the chat answers through, which the
composition root reaches through go-ai's client, and the prompt and limits each answer runs
under. It is fixed at startup. Each field has a `MIKOSHI_AGENT_<FIELD>` override, such as `MIKOSHI_AGENT_BASE_URL`.

| Field | Default | Meaning |
|-------|---------|---------|
| `base_url` | empty | The endpoint's base URL; empty configures none, and the message route answers 503 while the session routes serve |
| `model` | `agent` | The name the endpoint serves the model under, Torii's `agent` alias |
| `token` | empty | The bearer token, none sent when empty |
| `timeout` | 2m | The most one model call may take |
| `system_prompt` | [`agent.go`](../internal/config/agent.go) | The default system prompt |
| `max_calls` | 8 | The most model calls one answer makes |
| `lease` | 5m | How long a session's lease lasts from its take or its latest renewal |
| `read_text_cap` | 32768 | The most bytes of chunk text one read returns |
| `extract_text_cap` | 131072 | The most bytes of chunk text one extraction sends the model, `MIKOSHI_AGENT_EXTRACT_TEXT_CAP` |
| `event_text_cap` | 65536 | The most bytes of answer text a turn's event carries, at most 524288 |

`config.json` leaves `base_url` empty, and `config.local.json` sets it to Torii's agent alias on
the development gateway. The token is a secret, kept in the gitignored `secrets.json` or
`MIKOSHI_AGENT_TOKEN`, never in a committed file, a log, or a startup error. `mise run serve`,
`mise run dev`, and `mise run integration` set `MIKOSHI_AGENT_TOKEN`, when it is unset, from
fnox's `AI_GATEWAY_TOKEN` ([Secrets](secrets.md)). Startup refuses the block, naming the field,
when `base_url` is not an absolute `http` or `https` URL, a duration or a number is not
positive, `lease` is shorter than `timeout`, or `event_text_cap` is above 512 KiB. The endpoint
joins no readiness check.

## Ingress

The stream is one long HTTP response. Mikoshi serves HTTP/1.1; HTTP/2 comes from a TLS ingress
in front of it. The stream's writer sends a keepalive comment after 15 seconds with nothing
written, and sets each write's deadline to the server's `write_timeout` from that write, so a
stream outlasts the timeout while a stalled client fails within it. An ingress in front of
Mikoshi must:

- pass `text/event-stream` responses through unbuffered, flushing each event as it arrives;
- hold an idle or read timeout above the 15 s keepalive, so a quiet stream is not cut while the
  model thinks or a tool runs.

The stream is request-scoped: no answer needs a sticky session, since any replica serves any
session and the lease names the answer running on it.
