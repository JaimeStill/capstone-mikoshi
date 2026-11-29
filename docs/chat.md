# Chat

The chat answers a person's questions about one context. A person opens a session under a
context and sends it messages; an agent answers each through a tool-calling loop whose tools see
only that context, streaming its answer back as server-sent events and citing the passages it
used. Tool rules stored on the context tree decide whether each tool call runs, is refused, or
stops the answer for the person's decision, and one tool runs an analysis over another context
once a person approves it. The chat domain, [`domain/chat`](../domain/chat/doc.go), stores the
sessions and the rules, binds the tools, runs the answers, and serves them under
`/api/contexts/{id}/sessions` and `/api/contexts/{id}/rules`. The agent loop it runs lives in
[`sdk/agent`](../sdk/agent/doc.go).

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

Every tool call is checked against the loop's `Policy` before it runs. `allow` runs the call;
`deny` sends the model an error as its output; `ask` stops the answer once the model call's other
calls have run, reporting the turn and returning the calls pending a decision. A tool may declare
three things the check uses: a permission key, the argument whose value names what a call
reaches, such as a target; a normalizing step that rewrites the call's arguments before the
check, whose result the tool runs with and whose error is the call's error output; and a default
effect, `allow` when it declares none.

`Rules` is the rule-set policy. A rule names a tool and, to match only some calls, an argument
and its values, compared as the argument's text. Of the rules matching a call, a deny wins;
otherwise the more specific rules decide, a rule on an argument over a rule on the whole tool,
and among them an ask wins over an allow. A call no rule matches takes its tool's default.

`Loop.Resume` takes the stored items and one decision per pending call, approve or deny with an
optional note. It checks the policy again for each approval, so a deny added since the stop wins;
runs the approved calls; sends each denial as `{"error": "the person denied the call", "note"}`;
reports the decided outputs as a turn of call 0; and goes on, stopping again at the next ask. A
tool may also suspend its call, leaving it without an output while it waits on a decision of its
own, and the answer stops as at an ask; a resume approving the call runs the tool again. A run
over a session holding a call without an output is refused, so a stopped session goes on only
through a resume.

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
[`0017_chat_queued_message`](../data/migrations/0017_chat_queued_message.up.sql),
[`0022_chat_interaction`](../data/migrations/0022_chat_interaction.up.sql),
[`0023_chat_queued_message_interrupt`](../data/migrations/0023_chat_queued_message_interrupt.up.sql),
[`0024_chat_session_parent`](../data/migrations/0024_chat_session_parent.up.sql)), so any
replica serves any session, and a client never resends the transcript. Each turn also records
its served model, the one its [turn event](#the-turn-event) names
([`0020_chat_turn_model`](../data/migrations/0020_chat_turn_model.up.sql)); a turn appended before
that column has none.

A session is deleted, with its turns, its queued messages, its pending calls, and its child
sessions ([Bound analyses](#bound-analyses)), when its context is deleted, directly or with the
subtree above it, by cascade. Nothing deletes a session by request.

A session's last activity is its creation, a person's message reaching it, or a committed model
call, whichever came last, and it is idle from then. The `sessions` reclaimer on go-database's sweeper deletes the
sessions idle longer than its `age`, longest idle first, skipping a saved session and one under
a lease that has not expired ([`reclaim_idle.sql`](../domain/chat/statements/reclaim_idle.sql)).
A child session is never reclaimed of its own; it goes with its parent. Saving a session exempts
it until it is unsaved; saving changes no activity.

| Reclaimer | Owner | What it removes | Defaults |
|-----------|-------|-----------------|----------|
| `sessions` | `chat.Service.Reclaimer` | Sessions idle past `age`, neither saved nor leased, with their turns, queued messages, pending calls, and child sessions | `interval` 15m, `budget` 100, `age` 720h |

It runs as the items domain's reclaimers do, under its own advisory lock and the quiesce gate
([Items](items.md#reclamation)), and takes the sweep block's overrides,
`MIKOSHI_SWEEP_SESSIONS_INTERVAL`, `MIKOSHI_SWEEP_SESSIONS_BUDGET`, and
`MIKOSHI_SWEEP_SESSIONS_AGE`.

### The lease

An answer holds its session's lease, which the session's row records as a holder minted per
answer and an expiry. A message takes the lease when no lease holds the session or the lease has
expired, and no call is pending a decision ([The stop](#the-stop)). The holder renews it, to
`lease` from now, ahead of each model call, and releases it when the answer ends, even when its
request has ended. A replica that dies holding a lease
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
| `POST` | `/api/contexts/{id}/sessions/{session}/messages` | Send a message, `{"text", "interrupt"}`; 200 with the answer's event stream, or 202 while another answer holds the session or a plain message meets pending calls ([Messages and the queue](#messages-and-the-queue)) |
| `POST` | `/api/contexts/{id}/sessions/{session}/decisions` | Decide the pending calls, `{"decisions": [...]}`; 200 with the resumed answer's event stream ([The decisions](#the-decisions)) |
| `POST` | `/api/contexts/{id}/sessions/{session}/analyses` | Save a turn's answer as an analysis item, `{"seq", "name"}`; 201 with the item and its `Location`, `/api/items/{id}` |
| `GET` | `/api/contexts/{id}/rules` | The context's tool rules, `{"rules", "inherited"}` ([Tool rules](#tool-rules)) |
| `POST` | `/api/contexts/{id}/rules` | Add a rule, `{"tool", "argument", "values", "effect"}`; 201 with the rule and its `Location` |
| `DELETE` | `/api/contexts/{id}/rules/{rule}` | Remove the rule; 204 |

A session reads as `{"id", "context_id", "saved", "created_at", "active_at"}`; the read of one
session adds `turns`, each `{"seq", "items", "created_at"}`; `queued`, each queued message
`{"id", "text", "interrupt", "queued_at"}`; and `pending`, the calls the session waits on a
decision for, each `{"id", "call_id", "name", "arguments"}` ([The stop](#the-stop)). The page of
sessions takes a cursor and a size as the other collection reads do, and no `sort` or `filter`.
A child session ([Bound analyses](#bound-analyses)) is in no page, and every session route
answers 404 for it.

The routes refuse with:

- 400: a malformed id or body; an empty or blank message; a `sort` or `filter` on the read of
  sessions, or a cursor it did not issue; a saved answer's `seq` below 1, or a turn with no
  answer text; a rule naming an unknown tool, an argument its tool does not declare, values
  without an argument, an argument with no values, or an effect other than `allow`, `deny`, or
  `ask`, the detail naming the rule; decisions that do not decide each pending call exactly once,
  a decision other than `approve` or `deny`, `always` on a denial, or `always` on a call that
  names no value of its tool's permission key.
- 404: an unknown context; an unknown session, or a session of another context; a turn the
  session does not hold; an unknown rule, or a rule of another context.
- 409: decisions for a session with nothing pending, or whose lease another answer holds.
- 503: no agent is configured (`agent.base_url` is empty), on the message and decisions routes
  only; the database is unreachable.

## Messages and the queue

A message is `{"text", "interrupt"}`, `interrupt` false when absent. A message to a session with
no live lease and no pending call takes the lease and answers 200 with the answer's event stream.
While another request's answer holds the lease, the message is queued on the session and the
route answers 202 with the queued message, `{"id", "text", "interrupt", "queued_at"}`.

The lease holder takes queued messages, in the order they arrived, in the transaction that
renews the lease ahead of a model call, marking each with its holder so the session read leaves
it out while that holder holds the lease. Ahead of the first call of an answer to messages it
takes every queued message, the request's own among them. Ahead of any other call it takes only
interrupting messages: an interrupting message joins the answer at the next model-call boundary,
the model call or tool in flight finishing first, while a plain message waits for the answer to
settle. The holder adds the messages it takes to the call's input after the previous call's tool
outputs, announces each on its stream with a `message_started` that carries the id the 202
returned, and stores them in that call's turn. A message leaves the queue only in the
transaction that appends the turn holding it, which renews the lease first, so a holder that
has lost its lease appends nothing and no message is delivered twice on any replica. When a call
answers with no tool calls, the answer settles: the holder reads the queue once more in the
transaction that would release the lease. Messages queued meanwhile, plain or interrupting,
start the next run of the loop on the same stream, its calls numbered from 1 again under a fresh
`agent.max_calls`; an empty queue releases the lease, and `done` follows. Queuing a message
locks the session's row first, so a message sent as an answer ends is either taken by that
answer or finds the lease released and takes it itself.

While the session holds calls pending a decision, a plain message answers 202 and stays queued
until the resumed answer settles. An interrupting message denies the pending calls instead. When
no live lease holds the session, it takes the lease, denies each pending call with its text as
the note, records the decisions and emits `mikoshi.chat.interaction.decided` as
[the decisions route](#the-decisions) does, and answers 200 with the stream of the answer to it,
which takes the message at its first model call. While a live lease holds the session, it is
queued with 202, as any interrupting message is.

The interrupting message goes to the main agent. When a pending call is a child session's, the
parent's waiting `bound_analysis` call is denied with the same note, and the child is not
resumed, so it saves no analysis; the main agent reads the denials and answers the message
([Bound analyses](#bound-analyses)). The default system prompt tells the model that a person's
message arriving mid-answer may change the task, for it to fold into the work in progress or to
start over.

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
| `turn_committed` | `{"call", "citations"}` | The model call's turn appended, its place in the answer from 1, or 0 for a resumed answer's decided outputs, and its citations ([Citations](#citations)) |
| `done` | `{}` | The answer ended with a model call that called no tools, and no message is queued |
| `interaction_required` | `{"interactions": [{"id", "call_id", "name", "arguments"}]}` | The answer stopped for the person's decision on the calls listed ([The stop](#the-stop)) |
| `error` | `{"reason", "message"}` | The answer ended otherwise |

Text deltas, tool calls, and tool results repeat for each model call, each call ending with its
`turn_committed`, and `done`, `interaction_required`, or `error` comes last. A resumed answer
starts with a `tool_result` for each decided call and a `turn_committed` of call 0 for the turn
holding their outputs. An `error` names one reason:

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

Each session's agent has five tools, bound to the session's context. The first four default to
`allow`, so with no rule stored they run without approval; `bound_analysis` defaults to `ask`
([Tool rules](#tool-rules)).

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
- **`bound_analysis`** runs an analysis over another context, the target, through a sub-agent
  ([Bound analyses](#bound-analyses)), with a `target`, by id or by path of names from the root
  such as `/projects/harbor`, an `instruction`, and a `name`. Its output is
  `{"item_id", "content"}`, the saved markdown analysis's id and its text.

A tool refuses an argument it does not take, a missing or malformed one, a cursor its list did
not return, and an item the context does not cover, with an error output the model reads. Only
`ingest` writes chunks, so until it runs an item has none: search finds nothing, and read returns
the item's metadata with no chunks.

## Tool rules

A tool rule attaches to a context and decides the agent's tool calls in every session of the
context's subtree ([`0021_chat_rule`](../data/migrations/0021_chat_rule.up.sql)). A rule names a
`tool`, an `effect`, `allow`, `deny`, or `ask`, and, to match only some of the tool's calls, an
`argument` the tool declares with its `values`; a rule without an argument matches every call of
the tool. A call matches a rule on an argument when its value of the argument, as text, is one of
the rule's values. A rule is added and removed, never updated, and is deleted with its context,
directly or with the subtree above it, by cascade.

Each call is decided by one recursive walk up the session's context's parent chain to the root
([`path_rules.sql`](../domain/chat/statements/path_rules.sql), standard tier), read again for every
call, so a rule added or removed mid-answer applies to the next call:

1. A matching `deny` on any context of the path wins.
2. Otherwise the nearest context with a matching rule decides. Within it the more specific rule
   wins: a rule on an argument and its values over a rule on the whole tool; at equal
   specificity, `ask` over `allow`.
3. A call no rule matches takes its tool's default: `allow` for `search`, `list`, `read`, and
   `extract`, `ask` for `bound_analysis`.

A tool's permission key is the argument an `always` approval allows by ([The decisions](#the-decisions)):
`bound_analysis`'s is `target`, and the four others declare none. `bound_analysis` resolves its
target to the context's id before the check, so rules on it name context ids.

`GET /api/contexts/{id}/rules` reads the same walk: `{"rules", "inherited"}`, the context's own
rules in the order they were added, and, read-only, those of its ancestors, nearest first, each
list empty rather than null. A rule reads as `{"id", "context_id", "tool", "argument", "values",
"effect", "created_at"}`, `argument` and `values` absent on a rule for the whole tool.
`POST` adds one, `{"tool", "argument", "values", "effect"}`, answering 201 with the rule and a
`Location` of the request's path and the rule's id; the tools' names and parameter schemas check
it. `DELETE .../rules/{rule}` removes one, 204. Each add and removal emits its event in its
transaction ([Rule and decision events](#rule-and-decision-events)).

## The stop

A call the policy asks a person to decide stops the answer. The model call's other calls run,
and its turn is appended with each pending call stored in the turn's transaction: an id minted
for it, the session, the turn, the call's id, the tool, and the arguments after the tool's
normalizing step. The lease is released and the stream ends with `interaction_required`,
`{"interactions": [{"id", "call_id", "name", "arguments"}]}`. The session read lists the same
calls as `pending`. A pending call outlives a restart, any replica serves it, and it lasts as long
as its session, deleted with it by cascade, with no expiry of its own. While a call is pending, no
message takes the lease: a plain message is queued and an interrupting one answers the pending
calls ([Messages and the queue](#messages-and-the-queue)).

## The decisions

`POST /api/contexts/{id}/sessions/{session}/decisions` responds to the pending calls with
`{"decisions": [{"call_id", "decision", "note", "always"}]}`, one decision per pending call,
`approve` or `deny`, `note` sent to the model with a denial. In one transaction that locks the
session's row it reads the pending calls, checks the decisions against them, and takes the
lease, then answers 200 with the resumed answer's stream, the message route's events and endings.
Each approved call runs unless the policy now denies it; each denied call's output is
`{"error": "the person denied the call", "note"}`. Their `tool_result`s come first, then a
`turn_committed` of call 0 for the turn holding their outputs, and the answer goes on, taking only
interrupting messages until it settles and stopping again at the next ask.

The call-0 turn's transaction records each call's decision, its note, the response's decision id,
the time it was decided, and the request's id, with no approver. It emits one
`mikoshi.chat.interaction.decided` for the whole response beside the turn's
`mikoshi.chat.turn.committed`, which carries model `""`, no tool calls, and no text. A response
that fails before that turn commits leaves the calls pending. The calls of a child session
([Bound analyses](#bound-analyses)) that the response decided are recorded earlier, in the child's
own decided turn, and the one decided event names them too.

`always` on an approval also writes an allow rule at the session's context: on the tool's
permission key and the call's value of it, or on the whole tool when it declares none. A keyed
allow is more specific than a whole-tool `ask` on the same context, so it takes effect over it;
a whole-tool allow, from a tool with no permission key, stays behind a whole-tool `ask` on the
same context. The decided event names the rule; no `mikoshi.chat.rule.added` is emitted for it.

## Extraction

An extraction reads the chunk texts of the items `item_ids` names, in the order given, each
item's in chunk order and each item once, at most `agent.extract_text_cap` bytes in all. It
calls the model once, apart from the session's turns, with the texts and the instruction, its
output held to the schema by go-ai's strict structured output (a JSON Schema format named
`extraction`). Output that decodes as a JSON object is saved at once as an `application/json`
analysis named `name` and stands whatever becomes of the answer, even when the
answer is cancelled after it. Its origin is the context, the session, the instruction, the
schema, the served model, and one citation per chunk sent, with handles `h1`, `h2`, and on,
numbered within the extraction, not the session.

`extract` refuses an item the context does not cover, an item with no chunks, a malformed
argument, and a schema that is not a JSON object whose `type` is `object`, saving nothing and
calling no model. Output that is not a JSON object saves nothing. Each refusal is an error output the
model reads.

## Bound analyses

`bound_analysis` runs an analysis over a context other than the session's, the target. Its
normalizing step resolves the target, an id or a path of names from the root, to the context's id
through the contexts service ([Contexts](contexts.md#path-resolution)) before the policy check,
so the pending call and the stored rules name the id; an unknown target is the call's error
output. The tool defaults to `ask` and its permission key is `target`, so an `allow` rule on a
target pre-authorizes it, a `deny` refuses it, and an `always` approval allows that target from
then on.

An allowed or approved call runs a sub-agent in a child session, created on the call's first
run: a session under the target, keyed by its parent session, the parent's turn that holds the
call, and the call's id. A call id the model reuses after an earlier call of that id finished
gets a child of its own, and the earlier child is left as it was. The sub-agent runs under the same `agent` settings, the person's instruction its one message, with
only `search`, `list`, and `read` over the target, its handles numbered within its own session,
and each of its calls decided by the target's rules. Its turns are appended to the child session
in transactions that renew the parent's lease, and emit no `mikoshi.chat.turn.committed`: the
analysis's `mikoshi.item.created` stands for them. Its stream events are not forwarded to the
parent's stream. A child session is left out of the context's session list and every session
route, is never reclaimed of its own, and is deleted with its parent by cascade.

The sub-agent's answer is saved as a `text/markdown; charset=utf-8` analysis named `name`,
placed in the target when the target is explicit ([Items](items.md#analyses)). Its origin names
the session's context, the target, the parent session, the served model, the instruction, the
system prompt, the citations resolved over the child session's items, and the approval: the
decision id, the decision time, and the request id of the response that approved it, absent when
a rule allowed the call. The call's output is `{"item_id", "content"}`.

An ask in the child stops the whole answer. The child's turn stores its pending calls, the
parent's call stays without an output in the parent's turn, and the stream ends with
`interaction_required` listing the child's calls. A child's pending calls count as the parent's
while the parent's call, in the turn the child is keyed by, has no output: the parent's
`pending`, its `interaction_required`, its decisions route, and an interrupting message include
them, after the parent's own calls.

Every listed call has its own `call_id`, so a decision naming it decides that call alone. The
parent's own calls keep the ids its model issued; a child's call is listed as the parent's
`bound_analysis` call id, a `/`, and the id the child's model issued, such as `call-1/call-2`.
The resumed answer runs the waiting call again, which resumes the child with the person's
decisions, recorded in the child's decided turn; `always` on a child's call writes its rule at
the target. Once the child answers, the parent goes on with the call's output. A target that
resolves on resume to a context other than the one approved, or than the one its child runs
over, is refused with an error output, so a rename or a move after the stop can't redirect an
approval.

An interrupting message instead denies the child's pending calls and the parent's waiting call
with its text as the note, and the child is not resumed: it saves no analysis and keeps its turns
as they are. The child's decisions are recorded in the parent's call-0 turn's transaction, whose
`mikoshi.chat.interaction.decided` names the child's denied calls; the waiting call is not a
pending call of its own, so its denial is its output in that turn. With an output, the waiting call
no longer holds the parent back: `pending` drops the child's calls, and a decisions request
afterwards is a 409.

## The turn event

Each committed model call of a session a person created, not a child session, emits one
`mikoshi.chat.turn.committed` through the outbox, in the transaction that appends its turn
([`domain/chat/messaging.go`](../domain/chat/messaging.go)), so a cancelled or failed call emits none, and an answer that fails after some of its calls has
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

## Rule and decision events

A rule's add and removal, and a response's decisions, each emit one event through the outbox in
the transaction that makes the change ([`domain/chat/messaging.go`](../domain/chat/messaging.go)),
with the attributes and extensions [Stack](stack.md#messaging) lists. A refused request emits
none.

| Type | Subject | When | Data |
|------|---------|------|------|
| `mikoshi.chat.rule.added` | The rule's context's id | A rule is added | The rule, `{"id", "context_id", "tool", "argument", "values", "effect"}` |
| `mikoshi.chat.rule.removed` | The rule's context's id | A rule is removed | The rule as it stood, in the same shape |
| `mikoshi.chat.interaction.decided` | The session's id | A response's decided calls commit | `{"session_id", "decision_id", "calls": [{"interaction_id", "tool", "decision", "rule_id"}]}` |

A rule's `argument` and `values` are absent on a rule for the whole tool. A decided call's
`rule_id` names the allow rule an `always` approval wrote, absent otherwise. The decided event
never carries a call's arguments or a person's note. A response emits one, its subject the
session whose route took it, naming every call it decided, the session's own and its child
sessions', in the order `pending` lists them. An interrupting message's denials emit one the
same way.

## Configuration

The `agent` block configures the OpenAI-compatible endpoint the chat answers through, which the
composition root reaches through go-ai's client, and the prompt and limits each answer runs
under. It is fixed at startup. Each field has a `MIKOSHI_AGENT_<FIELD>` override, such as `MIKOSHI_AGENT_BASE_URL`.

| Field | Default | Meaning |
|-------|---------|---------|
| `base_url` | empty | The endpoint's base URL; empty configures none, and the message and decisions routes answer 503 while the session routes serve |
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
