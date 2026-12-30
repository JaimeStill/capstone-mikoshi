# Chat

The chat answers a person's questions about one context. A person opens a session under a
context and sends it messages; an agent answers each through a tool-calling loop whose tools see
only that context, streaming its answer back as server-sent events and citing the passages it
used. Tool rules stored on the context tree decide whether each tool call runs, is refused, or
stops the answer for the person's decision, and the agent starts sub-agents that analyze other
contexts while it goes on. The chat domain, [`domain/chat`](../domain/chat/doc.go), stores the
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

A tool may start background work as a task: its call answers at once, and the items the work
returns join the next model call's input, those of every task that ended by then together. When
the model answers without calling a tool while tasks run, the loop waits for a task's end or a
wake from its caller, then calls the model again, each such call counting toward the loop's
`MaxCalls`. The answer ends only once no task runs. A start beyond the loop's `MaxTasks` is
refused with an error output, and cancelling the answer cancels every task. The chat's
[sub-agents](#sub-agents) are such tasks. The chat sets no `MaxTasks`; it holds its running
sub-agents to `agent.max_subagents` itself, so a paused one holds no slot.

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
[`0024_chat_session_parent`](../data/migrations/0024_chat_session_parent.up.sql),
[`0027_chat_session_child_status`](../data/migrations/0027_chat_session_child_status.up.sql),
[`0028_chat_queued_message_child`](../data/migrations/0028_chat_queued_message_child.up.sql),
[`0030_chat_session_child_hold`](../data/migrations/0030_chat_session_child_hold.up.sql)), so any
replica serves any session, and a client never resends the transcript. Each turn also records
its served model, the one its [turn event](#the-turn-event) names
([`0020_chat_turn_model`](../data/migrations/0020_chat_turn_model.up.sql)); a turn appended before
that column has none.

A session lasts until a person deletes it, by request or with its context, directly or with the subtree
above it. None is deleted for its age, however long ago it was last active. A deletion takes its turns,
its queued messages, its pending calls, and its child sessions with their held results
([Sub-agents](#sub-agents)) by cascade. The analyses saved from it stay.

A session's last activity, `active_at`, is its creation, a person's message reaching it, or a committed
model call, whichever came last.

Two members stand from when a reclaimer deleted the sessions no one had saved, for the clients that
read them:

- `expires_at` is always null: nothing expires.
- `saved` is a mark a person sets and takes away again. It changes nothing else, `active_at` included,
  and saved or not, a session is kept.

A `sweep.sessions` block, which scheduled that reclaimer, is no configuration any more: a file that
still holds one is refused at startup, `unknown field "sessions"`, and an override of it in the
environment is ignored.

### The lease

An answer holds its session's lease, which the session's row records as a holder minted per
answer and an expiry. A message takes the lease when no lease holds the session or the lease has
expired, and no call is pending a decision ([The stop](#the-stop)). The holder renews it, to
`lease` from now, ahead of each model call, its sub-agents' calls among them, and releases it when
the answer ends, even when its request has ended. One lease covers the session and its
sub-agents. A replica that dies holding a lease
leaves it to expire, and the session's next message takes it then. An answer whose renewal finds
another holder ends with `lease_lost`.

## The HTTP API

The routes mount under `/api`, beside the contexts routes. Every refusal is a problem response.

| Method | Path | What it does |
|--------|------|--------------|
| `POST` | `/api/contexts/{id}/sessions` | Create a session under the context, with no body; 201 with the session and its `Location` |
| `GET` | `/api/contexts/{id}/sessions` | One page of the context's sessions, newest first |
| `PUT` | `/api/contexts/{id}/sessions/{session}` | Rename the session, as `{"name"}`; 200 with the session ([The session's name](#the-sessions-name)) |
| `DELETE` | `/api/contexts/{id}/sessions/{session}` | Delete the session, saved or not, with all it holds; 204 |
| `GET` | `/api/sessions` | One page of every context's sessions, the latest active first, or of those that `context` and `q` leave ([Every context's sessions](#every-contexts-sessions)) |
| `GET` | `/api/sessions/said` | One page of the turns in which the words of `q` were said, the latest first, each with its session and a passage ([What was said](#what-was-said)) |
| `GET` | `/api/contexts/{id}/sessions/{session}` | The session with its turns, oldest first, and its queued messages the answer holding its lease has not taken |
| `GET` | `/api/contexts/{id}/sessions/{session}/children/{child}` | The sub-agent's transcript: the child as the session's `children` list it, with its turns, oldest first ([Sub-agents](#statuses-and-the-session-read)) |
| `PUT` | `/api/contexts/{id}/sessions/{session}/saved` | Mark the session saved; 204 |
| `DELETE` | `/api/contexts/{id}/sessions/{session}/saved` | Take the mark away; 204 |
| `POST` | `/api/contexts/{id}/sessions/{session}/messages` | Send a message, `{"text", "interrupt", "to"}`; 200 with the answer's event stream, or 202 while another answer holds the session, a plain message meets pending calls, or `to` names a running or paused sub-agent ([Messages and the queue](#messages-and-the-queue)) |
| `POST` | `/api/contexts/{id}/sessions/{session}/decisions` | Decide the pending calls, `{"decisions": [...]}`; 200 with the resumed answer's event stream ([The decisions](#the-decisions)) |
| `POST` | `/api/contexts/{id}/sessions/{session}/analyses` | Save a turn's answer as an analysis item, `{"seq", "name"}`; 201 with the item and its `Location`, `/api/items/{id}` |
| `GET` | `/api/contexts/{id}/rules` | The context's tool rules, `{"rules", "inherited"}` ([Tool rules](#tool-rules)) |
| `POST` | `/api/contexts/{id}/rules` | Add a rule, `{"tool", "argument", "values", "effect"}`; 201 with the rule and its `Location` |
| `DELETE` | `/api/contexts/{id}/rules/{rule}` | Remove the rule; 204 |
| `GET` | `/api/tools` | The agent's tools, `{"tools": [{"name", "default", "key"}]}`, in the order the agent is given them ([Tool rules](#tool-rules)) |

A session reads as `{"id", "context_id", "name", "saved", "created_at", "active_at", "expires_at"}`; the read of one
session adds `turns`, each `{"seq", "items", "created_at", "citations"}`, whose citations are
those its `turn_committed` carried, resolved again from the session's turns up to and including
it, and `[]` for a turn that cites nothing ([Citations](#citations)); `queued`, each queued message
`{"id", "text", "interrupt", "queued_at"}`; and `pending`, the calls the session waits on a
decision for, each `{"id", "call_id", "agent", "name", "arguments"}` ([The stop](#the-stop)); and
`children`, its sub-agents ([Sub-agents](#statuses-and-the-session-read)). A turn's items read
as they are stored, `message`, `function_call`, `function_call_output`, and `reasoning`, except
for two that the session read gives in its own shape: a sub-agent's result the service delivered
reads as a `subagent_result` item, and a message redirected from a sub-agent as the person's
message with a `to` ([The read of results and redirects](#the-read-of-results-and-redirects)). The page of
sessions takes a cursor and a size as the other collection reads do, and no `sort` or `filter`.
A child session is in no page, and every session route answers 404 for it. Its transcript is
read under its parent, at `/api/contexts/{id}/sessions/{session}/children/{child}`, where `{id}`
is the parent's context.

The routes refuse with:

- 400: a malformed id or body; an empty or blank message; a message's `to` that is not a UUID; a
  `sort` on a read of sessions, a `filter` on one context's, or another than its two on every
  context's, or a cursor it did not issue; a saved answer's `seq` below 1, or a turn with no answer text; a rule naming an unknown tool, an argument its tool does
  not declare, values without an argument, an argument with no values, or an effect other than
  `allow`, `deny`, or `ask`, the detail naming the rule; decisions that do not decide each pending
  call exactly once, or that name a call as [The decisions](#the-decisions) says they can't, a
  decision other than `approve` or `deny`, `always` on a denial, or `always`
  on a call that names no value of its tool's permission key.
- 404: an unknown context, a filter's among them; an unknown session, or a session of another
  context; a message's `to`, or a transcript read's `{child}`, that names no sub-agent of the session; a turn the
  session does not hold; an unknown rule, or a rule of another context.
- 409: decisions for a session with nothing pending, or whose lease another answer holds; the
  deletion of a session whose lease an answer holds, the answer going on. A session whose answer waits
  on a decision holds no lease, and is deleted with its pending calls.
- 503: no agent is configured (`agent.base_url` is empty), on the message and decisions routes
  only; the database is unreachable.
- 504: the search of what was said took longer than its limit.

### The session's name

A session has no name, `null`, until its first message, whose beginning names it: the message on one
line, each run of white space one space, cut to 80 characters with an ellipsis the last. The message
names it whether an answer takes it or it queues, in the transaction that takes or queues it
([`lock_session.sql`](../domain/chat/statements/lock_session.sql)), and no later message changes the name.
A message to a sub-agent, one with a `to`, names nothing.

`PUT /api/contexts/{id}/sessions/{session}` gives it another, kept on one line too, of at most 200
characters; a blank name is a 400, and a child session, whose name is its analysis's, a 404. A name
given before the first message stands. A rename doesn't count as activity: the session keeps its place in
the read of every context's sessions. It emits `mikoshi.chat.session.renamed`
([Session events](#session-events)); a rename to the name the session has changes and emits nothing.

[`0041_chat_session_opening`](../data/migrations/0041_chat_session_opening.up.sql) named the sessions
that held a message before, the same way.

### Every context's sessions

`GET /api/sessions` pages the sessions of every context by last activity, the latest first, those
active at one time by id. Each is a session as the other reads give it, with two members more:
`path`, the contexts from the root down to the session's own, each `{"id", "name"}`, and
`needs_decision`, whether the read of that session would list a call in `pending` that no one has
decided, its own or a paused sub-agent's.

```json
{"id": "<id>", "context_id": "<id>", "saved": false, "created_at": "...", "active_at": "...",
 "expires_at": null, "path": [{"id": "<id>", "name": "root"}, {"id": "<id>", "name": "harbor"}],
 "needs_decision": true}
```

It takes `size` and `page` or `cursor` as the other collection reads do, no `sort`, and two filters,
which narrow it together, the total counting what they leave:

- `context`, a context's id: the sessions of it and of every context beneath it. An id that no
  context has is a 404.
- `q`, at most 200 characters: the sessions whose name and whose contexts' names, taken together,
  hold each of its words, in whatever case and with accents as they are, as the search's lexical
  ranking takes them. Part of a word matches, and `%` and `_` stand for themselves. The root's name
  isn't among them, since every session has it, and a session with no name is found by its contexts'
  alone.

An empty value is one left out. A cursor continues the read whose filters it is sent with. That they are
those it was read with isn't checked: under others a page holds only sessions that they allow, and
may miss some of the read's first. A cursor of the unfiltered read is a 400 under a filter, and the
other way round.

A session that becomes active while a person pages by cursor moves ahead of the cursor: no page
repeats it, one that hadn't been reached yet is missing from the pages after, and the next read
from the start gives it.

The page and its contexts' paths are two statements in one snapshot
([`all_sessions.sql`](../domain/chat/statements/all_sessions.sql),
[`context_paths.sql`](../domain/chat/statements/context_paths.sql)), so a page walks the tree once for
its contexts, not once for each session. [`0040_chat_session_recent`](../data/migrations/0040_chat_session_recent.up.sql)
indexes the last activity of the sessions that are no child, and the calls pending a decision. Over 10,000 sessions with 36,000 decided calls, a page of 50 with
its total takes about 2 ms in the database, wherever its cursor stands.

A filtered read is a statement of its own
([`filtered_sessions.sql`](../domain/chat/statements/filtered_sessions.sql)), so the read of all keeps
its index. The filtered one goes through every session, with no index: over 10,000 in 400 contexts a page
with its total takes 23 to 33 ms by words, however many, and 3 to 4 ms by a context.

### What was said

`GET /api/sessions/said` finds the turns of every context's sessions in which some words were said, the
latest first:

- `q`, required, at most 200 characters: a turn answers it when the messages in it, a person's and the
  agent's taken together, hold each of its words, in whatever case, as a word or a part of one, so a
  word of Japanese or Chinese is found with no space around it. `%` and `_` stand for themselves. One of
  the words must have two characters, or the answer is a 400: a character alone is in nearly every turn.
- `context`, as in the read above: the sessions of it and of every context beneath it.

```json
{"items": [{"said_at": "...", "session_id": "<id>", "seq": 3, "context_id": "<id>", "name": "Tariffs of 1906",
  "path": [{"id": "<id>", "name": "root"}, {"id": "<id>", "name": "harbor"}],
  "role": "assistant", "passage": "…each list since 1906 names the anchor first, then…"}],
 "more": true, "next": "..."}
```

`seq` is the turn's place in its session, and `role` says whose words the `passage` is of, `user` or
`assistant`: of the turn's messages, the part that holds the most of the words, on one line, about 200
characters at most, with an ellipsis where the message goes on. It is cut between words, or, where none
ends nearby, between characters as a reader sees them, never within one. It is the text as it was
written, Markdown and citation marks with it. A session of which several turns answer is there once for
each. The page takes `size` and `page` or `cursor`, and no `sort`, and counts no total.

A turn is one committed model call. A question whose answer first calls a tool and the answer that comes
after the tool's output are two turns, and words of which one stands in each alone are found in neither.

**What is searched** is what people wrote and what the agent answered, and nothing else: not a tool's
arguments or output, not reasoning, not a sub-agent's session, and not its result, which a turn holds as a
person's message ([The read of results and redirects](#the-read-of-results-and-redirects)). Of a message
that was redirected from a sub-agent the person's own words are searched, without the service's note. A
queued message is found once a turn holds it. The names of sessions and contexts are the other read's.

[`append_turn.sql`](../domain/chat/statements/append_turn.sql) writes the words, in small letters, to
`chat_said` in the statement that stores the turn, so a turn is never without them, and the row goes with
its turn by cascade: a session's or a context's delete leaves nothing of it to find. How letters beyond
ASCII are folded rests on the database's locale.

[`said_turns.sql`](../domain/chat/statements/said_turns.sql) reads by one of two indexes, as the words
ask: a trigram index finds a rare word of three characters or more, and the index of the time gives the
latest turns that hold a common one. A rare word of two characters has no trigram, and the read goes
through every row, as it does for a common word in a context that has few of the sessions. Over 50,000
turns holding 127 MB of words, on two processors, the first finds a page in 1 to 3 ms, a rare word of two
characters takes 0.1 to 0.2 s, and the common word in a small context 0.5 to 0.8 s. Each statement has
5 s, and one that takes longer is ended in the database, and answered with a 504 that says so.

[`0043_chat_said`](../data/migrations/0043_chat_said.up.sql) fills the table from the turns there are, by
the same rule. It runs before the service takes a request: 36 s for those 50,000 turns on two processors
that did nothing else, and 102 s while other programs kept them busy. Another instance that is up
meanwhile reads the sessions, and a turn it appends waits until the migration has ended. If it is of an
earlier version, that turn is stored and isn't searched, and so is each it appends after, so an earlier
version is stopped first. Where one wasn't, and has been since, the migration's own `INSERT`, with `ON
CONFLICT DO NOTHING` in place of its last semicolon, adds the turns that are missing and leaves the
others as they are.

The index is of the `pg_trgm` extension, which PostgreSQL ships and trusts: the service installs it itself
where its role owns the database or has `CREATE` on it, and needs no superuser, as pgvector does.

## Messages and the queue

A message is `{"text", "interrupt", "to"}`, `interrupt` false when absent. Without `to`, it goes
to the main agent; `to` names a sub-agent of the session ([Messages to a
sub-agent](#messages-to-a-sub-agent)). A message to a session with no live lease and no pending
call takes the lease and answers 200 with the answer's event stream. While another request's
answer holds the lease, the message is queued on the session and the route answers 202 with the
queued message, `{"id", "text", "interrupt", "queued_at"}`.

The lease holder takes queued messages, in the order they arrived, in the transaction that renews
the lease ahead of a model call, marking each with its holder so the session read leaves it out
while that holder holds the lease. Ahead of the first call of an answer to messages it takes every
queued message for the main agent, the request's own among them. Ahead of any other call it takes
only interrupting messages: an interrupting message joins the answer at the next model-call
boundary, the model call or tool in flight finishing first, while a plain message waits for the
answer to settle. While the main agent waits only on its sub-agents, the answer takes a plain
message at once too: a message queued on the replica running the answer wakes it, and it reads the
queue every second for a message another replica queued. The holder adds the messages it takes to
the call's input after the previous call's tool outputs, announces each on its stream with a
`message_started` that carries the id the 202 returned, and stores them in that call's turn. A
message leaves the queue only in the transaction that appends the turn holding it, which renews the
lease first, so a holder that has lost its lease appends nothing and no message is delivered twice
on any replica. When a call answers with no tool calls, the answer settles: the holder reads the
queue once more in the transaction that would release the lease. Messages queued meanwhile, plain
or interrupting, start the next run of the loop on the same stream, its calls numbered from 1 again
under a fresh `agent.max_calls`; an empty queue releases the lease, and `done` follows. Queuing a
message locks the session's row first, so a message sent as an answer ends is either taken by that
answer or finds the lease released and takes it itself.

While the session holds calls pending a decision, a plain message answers 202 and stays queued
until the resumed answer settles. An interrupting message denies the pending calls instead. When
no live lease holds the session, it takes the lease, denies each pending call with its text as
the note, records the decisions and emits `mikoshi.chat.interaction.decided` as
[the decisions route](#the-decisions) does, and answers 200 with the stream of the answer to it,
which takes the message at its first model call. While a live lease holds the session, it is
queued with 202, as any interrupting message is.

The pending calls an interrupting message denies include the paused sub-agents', which take
their denials and go on ([Asks](#asks)). The default system prompt tells the model that a person's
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
| `message_redirected` | `{"agent", "status"}` | The next `message_started`'s message was sent to the sub-agent `agent`, which is `finished`, `stopped`, or `failed`, so the main agent takes it ([Messages to a sub-agent](#messages-to-a-sub-agent)) |
| `message_started` | `{"id", "text", "agent"}` | A person's message the answer takes, the request's own among them, before the model call it is added to; `agent` names the sub-agent that takes it, absent for the main agent |
| `text_delta` | `{"delta"}` | Text the model's answer appends |
| `tool_call` | `{"call_id", "name", "arguments"}` | A tool call, its arguments the JSON text the model wrote, before the tool runs |
| `subagent_started` | `{"agent", "call_id", "target", "name"}` | A `start_subagent` call started the sub-agent `agent`, or a `relay_to_subagent` call or the decisions resumed it, before the call's `tool_result` ([Sub-agents](#sub-agents)) |
| `tool_result` | `{"call_id", "name", "output"}` | The call's output, the tool's JSON or `{"error": "..."}` |
| `turn_committed` | `{"call", "citations"}` | The model call's turn appended, its place in the answer from 1, or 0 for a resumed answer's decided outputs, and its citations ([Citations](#citations)) |
| `subagent_paused` | `{"agent", "interactions"}` | The sub-agent stopped at calls a person must decide, listed as `interaction_required` lists them ([Asks](#asks)) |
| `subagent_finished` | `{"agent", "status", "item_id"}` | The sub-agent ended `finished`, `stopped`, or `failed`, `item_id` its analysis, present only when it finished |
| `done` | `{}` | The answer ended with a model call that called no tools, no sub-agent runs, and no message is queued |
| `interaction_required` | `{"interactions": [{"id", "call_id", "agent", "name", "arguments"}]}` | The answer stopped for the person's decision on the calls listed ([The stop](#the-stop)) |
| `error` | `{"reason", "message"}` | The answer ended otherwise |

Text deltas, tool calls, and tool results repeat for each model call, each call ending with its
`turn_committed`, and `done`, `interaction_required`, or `error` comes last. A sub-agent's
`text_delta`, `tool_call`, `tool_result`, and `turn_committed` carry `agent`, its id, and
interleave with the main agent's; the stream sends one event at a time. A resumed answer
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
the origin alone. Saving reads the session without writing to it: its saved mark and its last
activity are unchanged.

### Saving an analysis from the model

The main agent's `save_analysis` tool saves the Markdown `content` the model writes, byte for
byte, as a `text/markdown; charset=utf-8` analysis in the session's context, named `name`, or
`answer-<seq>.md` when `name` is empty, `seq` the calling turn's number. The tool's description
tells the model to call it when the person asks to save or keep an answer, a summary, or notes.
Its origin takes a saved answer's shape, so a client shows it as a saved answer: the context,
the session, the calling turn's number as `turn_seq`, the person's messages the answer
answered, the system prompt, the turn's served model, and the content's `[hN]` marks resolved
over the session's items through the calling turn. The calling turn is the turn the model call
that requested the tool commits, one past the session's last turn; for a call a person decided
([The decisions](#the-decisions)), it is the turn that holds the call. Its messages are counted
as a saved answer's are, the running turn's own among them.

The analysis is saved while the tool runs and stands whatever becomes of the answer. Content
that is empty or only white space, a name the items service refuses, and a malformed argument
are error outputs the model reads, and save nothing.

## The tools

Each session's agent has nine tools, bound to the session's context. All but `start_subagent`
default to `allow`, so with no rule stored they run without approval; `start_subagent` defaults
to `ask` ([Tool rules](#tool-rules)).

- **`search`** runs [search](search.md) over the context, with the query, an optional size, and
  optional `filters`, any of search's item and source filters ([Filters](search.md#filters)). Its
  output is the hits, each with its handle, its text, and its occurrences.
- **`list`** pages the items the context covers
  ([Items](items.md#reads-references-and-covered-items)), in creation order, with an optional
  cursor and size, the size bounded by the `reads` block.
- **`read`** returns one covered item's metadata and its chunk texts in chunk order, each chunk
  with its handle, source kind, key, and span. The text stops at `agent.read_text_cap` bytes, and
  the output then says so and how many chunks it shows.
- **`history`** reads what happened in the context from the `MIKOSHI` stream
  ([History](#the-history-tool)).
- **`extract`** saves structured data from covered items as an analysis
  ([Extraction](#extraction)), with a `name`, an `instruction`, a JSON `schema`, and `item_ids`.
  Its output is `{"item_id", "content"}`, the new item's id and its JSON, adding `truncated` and
  a `note` when the text stopped at the cap.
- **`save_analysis`** saves Markdown the model writes as an analysis
  ([Saving an analysis from the model](#saving-an-analysis-from-the-model)), with the `content`
  and an optional `name`. Its output is `{"item_id", "name"}`.
- **`start_subagent`** starts a sub-agent over another context, the target
  ([Sub-agents](#starting)), with a `target`, by id or by path of names from the root such as
  `/projects/harbor`, an `instruction`, and a `name`. It answers at once,
  `{"subagent_id", "target", "name", "status": "running"}`, and the sub-agent's result reaches the
  main agent later.
- **`relay_to_subagent`** sends a sub-agent a further message, or resumes one that has ended,
  with a `subagent_id` and a `text` ([Relay, stop, and resume](#relay-stop-and-resume)).
- **`stop_subagent`** stops a running sub-agent, with a `subagent_id`.

A sub-agent has `search`, `list`, `read`, and `history` alone, over its target: no `extract`
or `save_analysis`.

A tool refuses an argument it does not take, a missing or malformed one, a cursor its list did
not return, and an item the context does not cover, with an error output the model reads. Only
[ingest](ingest.md) writes chunks, so until an item's content is ingested it has none: search
finds nothing, and read returns the item's metadata with no chunks.

### The history tool

`history` reads the service's events from the `MIKOSHI` JetStream stream. The composition root
hands the chat domain the broker as go-messaging's `History` interface. The tool's output is
`{"events", "next"}`, and each event is `{"sequence", "type", "subject", "time", "data"}`: its
stream sequence, its type, its CloudEvents subject, its time, and its data as the event carries
it.

- **Scope.** The tool returns an event in four cases:
  - Its subject is a context of the session's context's subtree, or an item the context covers,
    as they stand at the call. So the tool returns a context's events, a covered item's
    `mikoshi.item.created`, the references added to and removed from the subtree's contexts, and
    the subtree's turn and rule events, and leaves out an event about a context or item outside
    the scope.
  - It is a content event, `mikoshi.content.batch.committed`, `mikoshi.content.ingested`, or
    `mikoshi.content.ingest.ended`, whose subject, a SHA-256, is the content of an item the
    context covers at the call ([Ingest](ingest.md#events)).
  - It is a `mikoshi.chat.interaction.decided` in a session of one of the subtree's contexts,
    child sessions included, as `chat_session` holds them at the call. A decision whose session
    is gone, deleted by a person or with its context, is left out.
  - It is a `mikoshi.context.deleted` or `mikoshi.item.deleted` whose id entered the scope in the
    stream after the latest reset: a context created or moved under a context in the scope, or
    an item added to one ([How history finds deletions](#how-history-finds-deletions)).
- **The reset.** History begins after the latest `mikoshi.database.reset`. The tool returns no
  event at or before it, nor the reset itself.
- **Order and pages.** Events come newest first. `size` defaults to the `reads` block's default
  and is refused above its maximum. `next`, absent on the last page, is `<created>:<sequence>`:
  the stream's creation time in Unix nanoseconds, as go-messaging's `History.Info` reports it,
  and the stream sequence of the page's oldest event, each in decimal. The root
  [`cursor`](../cursor/doc.go) package writes and reads it. Passing it back as `cursor` returns
  the events before it. The tool refuses a cursor in any other form, a bare sequence included,
  and one whose creation time isn't the stream's: such a cursor was taken before the stream was
  deleted and created again, so its sequence now names another event. The error tells the model
  to read again without a cursor.
- **Filters.** `types` names event types from the tool's list, which its JSON Schema enumerates:
  Mikoshi's event types other than the reset, an ingest's retry, a session's, and
  `mikoshi.chat.interaction.required`. Without `types`, the tool reads every type.
  `since` and `until` are RFC 3339 times, each inclusive, compared with each event's `time`.
- **What it leaves out.** A `mikoshi.chat.turn.committed` is returned without its `text` and
  `truncated`; the session's turns keep the answer's text, and a saved answer is an analysis item.

The tool refuses an unknown argument, a malformed value, an unknown type, `until` before `since`,
a cursor the tool didn't write or one from a recreated stream, and a cursor at or before the
latest reset with an error output the model reads. When the broker fails a read, the failure is
the call's error output, and the answer goes on.

Each call reads the stream's info, scans the stream's headers from the reset, keeps the
sequences of one page, and then fetches those events whole. When the types it reads include a
deletion type, it first reads the events of the deletion replay whole. The call runs under the
answer's context, so cancelling the answer ends the scan.

### How history finds deletions

The tool learns which ids entered the scope by replaying one read of `mikoshi.context.created`,
`mikoshi.context.moved`, `mikoshi.context.deleted`, `mikoshi.context.item.added`,
`mikoshi.context.item.removed`, and `mikoshi.item.deleted` from the reset, in stream order. The
replay keeps each context's parent and the items placed in it as they stood at each event:

- A context is in the scope at an event when its chain of parents then reaches the session's
  context. A context the replay never places, other than the session's own, is outside it.
- A context created or moved into the scope enters with every context then beneath it and every
  item then placed in them. An item added to a context in the scope enters.
- The replay forgets a deleted context with every context beneath it and the items placed in
  them, and removes a deleted item from every context it was placed in. So a context moved away
  or deleted, or an item withdrawn or deleted, before its parent entered does not enter with it.
- Once an id enters, the tool returns its later deletion.

The tool misses two deletions, and its description says so: one whose entry into the scope
predates the retained stream, and one of an item only a query context's filter selected.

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
3. A call no rule matches takes its tool's default: `ask` for `start_subagent`, `allow` for the
   others, `extract` and `save_analysis` among them, so a rule makes either ask or deny.

A tool's permission key is the argument an `always` approval allows by ([The decisions](#the-decisions)):
`start_subagent`'s is `target`, and the others declare none. `start_subagent` resolves its
target to the context's id before the check, so rules on it name context ids.

`GET /api/tools` lists the tools a rule may name, `{"tools": [{"name", "default", "key"}]}`, in
the order the agent is given them; the add checks a rule's tool against the same list. `default`
is the effect of a call no rule decides, and `key` is the tool's permission key, absent when the
tool declares none. A client reads the tools, their defaults, and their permission keys from this
route rather than keeping its own list.

`GET /api/contexts/{id}/rules` reads the same walk: `{"rules", "inherited"}`, the context's own
rules in the order they were added, and, read-only, those of its ancestors, nearest first, each
list empty rather than null. A rule reads as `{"id", "context_id", "tool", "argument", "values",
"effect", "created_at"}`, `argument` and `values` absent on a rule for the whole tool.
`POST` adds one, `{"tool", "argument", "values", "effect"}`, answering 201 with the rule and a
`Location` of the request's path and the rule's id; the tools' names and parameter schemas check
it. `DELETE .../rules/{rule}` removes one, 204. Each add and removal emits its event in its
transaction ([Rule and decision events](#rule-and-decision-events)).

## The stop

A call the policy asks a person to decide stops the main agent. The model call's other calls run,
and its turn is appended with each pending call stored in the turn's transaction: an id minted for
it, the session, the turn, the call's id, the tool, and the arguments after the tool's normalizing
step. A sub-agent's ask pauses that sub-agent alone ([Asks](#asks)). Once no sub-agent runs, the
lease is released and the stream ends with `interaction_required`, `{"interactions": [{"id",
"call_id", "agent", "name", "arguments"}]}`, the main agent's calls first, then each paused
sub-agent's. `agent` is the id of the sub-agent that asks, or `null` for the main agent. The
session read lists the same calls as `pending`, followed by the decided calls of any sub-agent
waiting for a slot, each with its `decision` ([Asks](#asks)). The results of sub-agents that
ended after the main agent's last model call stay held for the resumed answer ([Held results and
cut-off](#held-results-and-cut-off)). A pending call outlives a restart, any replica serves it,
and it lasts as long as its session, deleted with it by cascade, with no expiry of its own. While
a call is pending, no message takes the lease: a plain message is queued and an interrupting one
answers the pending calls ([Messages and the queue](#messages-and-the-queue)).

## The decisions

`POST /api/contexts/{id}/sessions/{session}/decisions` responds to the pending calls with
`{"decisions": [{"id", "call_id", "decision", "note", "always"}]}`, one decision per pending call,
`approve` or `deny`, `note` sent to the model with a denial. A decision names its call by the
pending call's `id`, by its `call_id`, or by both. In one transaction that locks the
session's row it reads the pending calls, checks the decisions against them, and takes the
lease, then answers 200 with the resumed answer's stream, the message route's events and endings.
A response that leaves a pending call undecided is refused whole, and nothing resumes. Each
approved call runs unless the policy now denies it; each denied call's output is
`{"error": "the person denied the call", "note"}`. Their `tool_result`s come first, then a
`turn_committed` of call 0 for the turn holding their outputs, and the answer goes on, taking only
interrupting messages until it settles and stopping again at the next ask. Each paused sub-agent
resumes within the answer as slots allow, and the rest wait for a slot ([Asks](#asks)); when the
main agent had no call of its own pending, it waits for its sub-agents' results before its first
model call.

Models issue the call ids, so two pending calls can share a `call_id`, and `id` tells them apart.
The response is refused with a 400, and every call still waits, when a decision

- names no call, by neither `id` nor `call_id`;
- has an `id` and a `call_id` that name different calls;
- names a `call_id` alone that two pending calls share, for which the detail says to decide each
  by its `id`;
- names a call that another decision names already, by either name;
- approves a call whose `call_id` another call in the same turn of its agent has, whether that one is
  pending or has already run.

Calls in one turn with one `call_id` can't be told apart once the turn goes on: approving the one that
waits could run the other again. So such a call can only be denied, by `id` or by an interrupting
message, and two pending ones only together. Neither then runs, and the output of one that has already
run stays as it was. Each denial's own note is recorded, and each denied call's output gives the model
the notes of both, a line each, or one when they are equal. When the other call had already run, the
denial's `tool_result` has the right `call_id` but may carry the other call's `name`.

The call-0 turn's transaction records each call's decision, its note, the response's decision id,
the time it was decided, and the request's id, with no approver. It emits one
`mikoshi.chat.interaction.decided` for the whole response beside the turn's
`mikoshi.chat.turn.committed`, which carries model `""`, no tool calls, and no text. A response
that fails before that turn commits leaves the calls pending. The response's decisions on paused
sub-agents' calls are recorded in the same transaction or, when the main agent had no call
pending, in a transaction of their own that renews the lease before the sub-agents resume. Either
transaction marks each decided sub-agent with the response's id until it runs again, and the one
decided event names the sub-agents' calls too.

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

## Sub-agents

The main agent analyzes a context other than the session's, the target, by starting a sub-agent
over it, and goes on while the sub-agent works. One answer runs several sub-agents at once; the
main agent messages, resumes, and stops them with its tools, and a person reaches one with a
message's `to`.

### Starting

`start_subagent`'s normalizing step resolves the target, an id or a path of names from the root,
to the context's id through the contexts service ([Contexts](contexts.md#path-resolution)) before
the policy check, so the pending call and the stored rules name the id; an unknown target is the
call's error output. The tool defaults to `ask` and its permission key is `target`, so an `allow`
rule on a target pre-authorizes it, a `deny` refuses it, and an `always` approval allows that
target from then on. A target that resolves on resume to a context other than the one approved is
refused with an error output, so a rename or a move after the stop can't redirect an approval.

An allowed or approved call creates a child session and answers at once, `{"subagent_id",
"target", "name", "status": "running"}`, `subagent_id` the child session's id, after
`subagent_started`. The sub-agent runs as a background task of the answer
([The agent loop](#the-agent-loop)), within the answer's request, which stays open while any
sub-agent runs. At most `agent.max_subagents` sub-agents run at once, and a paused one holds no
slot ([Configuration](#configuration)). A start beyond the limit is refused with an error output
that names the limit and the running sub-agents' ids and tells the model to end its turn to wait
for their results.

The sub-agent runs under the same `agent` settings and system prompt, the instruction its one
message, with only `search`, `list`, and `read` over the target, so it starts no sub-agent of its
own. Its handles are numbered within its own session, and each of its calls is decided by the
target's rules. Its turns are appended to the child session in transactions that renew the
session's lease, and emit no `mikoshi.chat.turn.committed`: the analysis's `mikoshi.item.created`
stands for them.

A child session is a session under the target, keyed by its parent session, the parent's turn
that holds the call, and the call's id, one per call. It is left out of the context's session list
and every session route, is never reclaimed of its own, and is deleted with its parent by cascade.

The main agent's system prompt is `agent.system_prompt` followed by a paragraph on sub-agents:
that `start_subagent` answers at once and at most `agent.max_subagents` run at once, that each
result arrives as a message from the service, not the person, that it ends its turn when nothing
is left but to wait, when to relay to or stop a sub-agent, and that a message naming a sub-agent
that isn't running reaches it with a note. A sub-agent's prompt, and the system prompt an origin
records, are `agent.system_prompt` alone.

### Statuses and the session read

A child is `running` while its sub-agent works, `paused` while it waits on a person's decision
([Asks](#asks)), `finished` once it saved its analysis, `stopped` once `stop_subagent` or a
[cut-off](#held-results-and-cut-off) ended it, and `failed` once its sub-agent failed. The
session read's `children` lists every child of the session in the order each first started,
each `{"id", "call_id", "turn", "target", "name", "status", "item_id", "started_at",
"ended_at"}`: the start call's id and the seq of the parent's turn holding it, the target's id,
the analysis's name, the status, the analysis it last saved, null until it first finishes, and
when its latest run started and ended, `ended_at` null while it runs or waits.

The read of a sub-agent's transcript, a `GET` of
`/api/contexts/{id}/sessions/{session}/children/{child}`, answers with the child in that same
shape, adding its `turns`, each `{"seq", "items", "created_at", "citations"}` as the session
read's are, with each turn's citations resolved from the child's own turns up to and including
it. It answers 404 for a `{child}` that is no child of the session, and for a session of another
context than `{id}`.

### Results

A finished sub-agent's answer is saved as a `text/markdown; charset=utf-8` bound analysis named
`name`, placed in the target when the target is explicit ([Items](items.md#analyses)). Its origin
names the session's context, the target, the parent session, the child session as
`subagent_session_id`, the served model, the instruction, the system prompt, the citations
resolved over the child session's items, and the approval: the decision id, the decision time,
and the request id of the response that approved the start, absent when a rule allowed it. A
sub-agent that fails or is stopped saves nothing.

When a sub-agent ends, the stream sends `subagent_finished`, and the main agent receives, ahead of
its next model call, a `user` message from the service holding one JSON object: `{"subagent_id",
"target", "name", "status", "item_id", "content"}` for a finished sub-agent, and `{"subagent_id",
"target", "name", "status", "error"}` for one that stopped or failed. Results that arrive together
join one model call's input. When the main agent answers without tool calls while sub-agents run,
the answer waits for a result or a message, each wake counting toward `agent.max_calls`, and ends
only once none runs.

### The read of results and redirects

The session read gives each result the service delivered as a `subagent_result` item in the turn
that took it, `{"type": "subagent_result", "subagent_id", "target", "name", "status", "item_id",
"content"}` for a finished sub-agent and `{"type": "subagent_result", "subagent_id", "target",
"name", "status", "error"}` for one that stopped or failed, the members of the JSON the main agent
received. The read recognizes a result as a user message of one text part whose text is a JSON
object holding only a result's members, with a `subagent_id` naming a child of the session and a
child status. A message whose JSON names no child of the session, holds another member, or isn't
a JSON object stays a `message`.

A message the main agent took in place of an ended sub-agent ([Messages to a
sub-agent](#messages-to-a-sub-agent)) reads as the person's message, its text without the
service's note, with `to`, the id of the sub-agent it was sent to: `{"type": "message", "role":
"user", "content": [{"type": "input_text", "text"}], "to"}`. The read recognizes one by the
service's note naming a child of the session and a child status.

Only the read changes. The stored turns keep the user messages the model received, so turns stored
before the read recognized results read the same way, and the model still receives what it did. The read of a
sub-agent's transcript gives its items as stored, since a sub-agent starts no sub-agent.

### The stream

A sub-agent's events share the answer's stream with the main agent's
([The stream's events](#the-streams-events)). Its `text_delta`, `tool_call`, `tool_result`, and
`turn_committed` carry `agent`, its id; `subagent_started`, `subagent_paused`, and
`subagent_finished` mark its runs; `message_started` carries `agent` for a message it takes; and
`message_redirected` precedes a message sent to it after it ended. The events are the stream's
alone: sub-agents add no `mikoshi.*` event type.

### Messages to a sub-agent

A message's `to` names a sub-agent of the session by its id; one naming no child of the session is
a 404. The message queues on the session, under its one lease, and who takes it is decided when it
is taken, by the sub-agent's status then:

- **Running**: the route answers 202 without taking the lease, and the sub-agent takes the message
  when its next model call, its first included, reads its input; in the first call the message
  follows the sub-agent's instruction. A `message_started` that carries `agent` announces it.
- **Paused**: the message is held for the sub-agent, which takes it after its decided turn once
  the decisions resume it. A plain one answers 202; an interrupting one denies every pending call
  as an interrupting message to the main agent does ([Messages and the
  queue](#messages-and-the-queue)), and stays held.
- **Finished, stopped, or failed**: the message is the main agent's, queued and taken as any
  other. The model reads it after the note `(service) This message was sent to sub-agent <id>,
  which is <status>:` and a blank line, and the stream sends `message_redirected` before its
  `message_started`.

The 202 and the session read's `queued` don't name the sub-agent.

### Relay, stop, and resume

`relay_to_subagent`, `{"subagent_id", "text"}`, and `stop_subagent`, `{"subagent_id"}`, are the
main agent's alone. Both default to `allow` and declare no permission key, and an id naming no
child of the session is an error output naming it.

A relay to a running sub-agent queues the text for it, as a message sent to it is queued, and
answers `{"subagent_id", "status": "running", "queued": true}`; one to a paused sub-agent queues
it as held, `status` `paused`. A relay to a finished, stopped, or failed sub-agent resumes it from
its child session's turns, the text its next message, under a fresh `agent.max_calls`, and
answers as a start does, after a `subagent_started` carrying the relay's call id. The resume
counts toward `agent.max_subagents`, and the rules on `start_subagent`'s `target` are checked
again over the target, the relayed text, and the name: a `deny` refuses it with an error output,
and an `allow` or an `ask` resumes it under the original start's approval. A relay to a sub-agent
whose turns end at a call waiting on a decision is refused with an error output. The child's
`started_at` moves to the resume, its `ended_at` clears, and it keeps its place in `children`.

A resumed answer is saved as a new bound analysis, placed as the first was, its origin's
instruction the relayed text, its approval the original start's, and its `continues` the analysis
the child last saved, absent when it saved none ([Items](items.md#analyses)). A run that saves
nothing leaves the child holding the analysis an earlier run saved.

`stop_subagent` cancels a running sub-agent, which saves nothing, ends `stopped`, and sends
`subagent_finished`. Once the sub-agent has ended, the call answers `{"subagent_id", "status":
"stopped"}`, and the main agent receives the stopped sub-agent's result ahead of its next model
call. Stopping a sub-agent that isn't running, or that has begun saving its answer, is an error
output.

### Asks

A sub-agent's call that the target's rules ask a person to decide pauses that sub-agent alone. The
call is stored as pending under its child session, the child is `paused`, the stream sends
`subagent_paused` with its pending calls, and the main agent and the other sub-agents go on. The
paused sub-agent's slot is free for another. Once nothing runs, the answer ends with
`interaction_required` ([The stop](#the-stop)), each paused sub-agent's calls after the main
agent's, in the order the children were created. A sub-agent's call is listed as its start call's
id, a `/`, and the id the sub-agent's model issued, such as `call-1/call-2`, with the sub-agent's
id as its `agent`.

The decisions route decides them all ([The decisions](#the-decisions)). Its answer resumes the
paused sub-agents, oldest first, up to the free slots, each as a running child of the answer,
after `subagent_started`: the sub-agent's decided turn, numbered 0, then the messages held for it,
then its model calls, its answer saved under the run's instruction and the original start's
approval. `always` on a sub-agent's call writes its rule at the target.

A decided sub-agent with no free slot stays `paused` with its decisions recorded, waiting for a
slot rather than a person, and no sub-agent fails for want of one. The session read lists its
decided calls in `pending` after the calls that wait on a person, each with `"decision":
"approve"` or `"deny"`; `interaction_required` never lists them, and neither the decisions route
nor an interrupting message decides them again. Ahead of each model call, its first included, an
answer resumes the sub-agents waiting for a slot into the slots then free, those decided earliest
first, so a sub-agent's end frees its slot for one at the main agent's next model call. Once
nothing runs, an answer with sub-agents still waiting starts them rather than settling, unless the
main agent stopped at an ask; those it leaves waiting resume at the session's next answer, to any
message or to the next decisions.

An interrupting message, to the main agent or to a paused sub-agent, denies every pending call, the
sub-agents' among them, with its text as the note, and the sub-agents take their denials and go on.

### Held results and cut-off

Each sub-agent run's result is held as a row of its own on its child session, written in the
transaction that ends the run and deleted in the transaction that appends the main agent's turn
taking it, so a sub-agent that ended twice has both results delivered, each once. Ahead of its
first model call, before the messages it takes, an answer delivers every result held on the
session's children: those of sub-agents that ended without the main agent taking the result
before an answer was cut off, ended with an error, or stopped for a decision, and those of
cut-off sub-agents. Each result reaches the main agent through the answer that ran its sub-agent
or through the session's next.

A disconnect or a shutdown cancels the answer's running sub-agents, which record nothing; their
children read `running` until the session's next answer. That answer marks each `stopped`, holds
its result, `{"subagent_id", "target", "name", "status": "stopped", "error"}`, the error naming
the cut, and sends no `subagent_finished`. A child paused at the cut stays paused.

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
| `model` | The served model: the `root` of the endpoint's `/v1/models` entry for `agent.model`, such as `openai/gpt-oss-120b` behind the model gateway's `agent` alias; the name the response reports when the entry has none |
| `tool_calls` | The name of each tool the call called, in call order |
| `citations` | The turn's citations, as its `turn_committed` carries them |
| `text` | The call's answer text, cut at a character boundary to `agent.event_text_cap` bytes |
| `truncated` | Whether `text` was cut |

## Session events

A person's create, rename, and deletion of a session each emit one event through the outbox in the
transaction that makes the change, with the attributes and extensions [Stack](stack.md#messaging)
lists. A refused request emits none. A session has no end of its own, but the events about it do, after
the stream's `max_age` ([Stack](stack.md#messaging)), so they are news of it and never its record.

| Type | Subject | When | Data |
|------|---------|------|------|
| `mikoshi.chat.session.created` | The session's context's id | A session is created | `{"id", "context_id", "name"}`, `name` null |
| `mikoshi.chat.session.renamed` | The session's context's id | A person gives it another name | `{"id", "context_id", "name"}`, the new name |
| `mikoshi.chat.session.deleted` | The session's context's id | A person deletes it | `{"id", "context_id"}` |

Some changes of a session emit none of them:

- The name its first message gives. The session's next `mikoshi.chat.turn.committed` follows it, unless
  that answer fails before its first turn.
- A save and an unsave.
- Its deletion with its context, which `mikoshi.context.deleted` announces once for the whole subtree,
  or in a reset of the database, which `mikoshi.database.reset` announces.
- A child session's start and end.

## What waits on a person

`mikoshi.chat.interaction.required` says that a session began to wait on a person's decision. Its
subject is the id of the session a response goes to, a sub-agent's parent, and its data
`{"session_id", "calls": [{"interaction_id", "tool"}]}`, the calls in the order the model made them,
never their arguments. It is emitted in the transaction that makes the wait readable, so a read after
it finds the wait or what came of it:

- the main agent's turn that stores its pending calls, after the turn's `mikoshi.chat.turn.committed`,
  while its sub-agents may still work;
- a sub-agent's pause, one event for each sub-agent and each pause.

The event is a prompt to read again, never the truth of what waits. By the time a client has it, the
calls may be decided or the session gone, and an event may come twice. What waits is `needs_decision` in
the read of every context's sessions, and `pending` in a session's own read. A client that reads again
after each event below, and once when it connects, ends with the service's answer:

| The wait ends when | The event |
|--------------------|-----------|
| A person decides the calls, the session's own and its sub-agents' in one response | `mikoshi.chat.interaction.decided` |
| An interrupting message, to the main agent or a paused sub-agent, denies them | `mikoshi.chat.interaction.decided` |
| A person deletes the session | `mikoshi.chat.session.deleted` |
| The session's context, or the paused sub-agent's target, is deleted, itself or under an ancestor | `mikoshi.context.deleted`, its subject the context the request named |
| The database is reset | `mikoshi.database.reset` |
| `stop_subagent` stops a sub-agent in the moment its pause commits | None of its own: the main agent's next `mikoshi.chat.turn.committed` follows, unless the answer is cut off first |

A plain message ends no wait: it is queued behind it. Nor does a disconnect, a shutdown, or a failed
answer: the calls stay pending.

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
| `model` | `agent` | The name the endpoint serves the model under, the model gateway's `agent` alias |
| `token` | empty | The bearer token, none sent when empty |
| `timeout` | 2m | The most one model call may take |
| `system_prompt` | [`agent.go`](../internal/config/agent.go) | The default system prompt |
| `max_calls` | 8 | The most model calls one answer makes |
| `max_subagents` | 4 | The most sub-agents one answer runs at once, a paused one not counted ([Sub-agents](#starting)), `MIKOSHI_AGENT_MAX_SUBAGENTS` |
| `lease` | 5m | How long a session's lease lasts from its take or its latest renewal |
| `read_text_cap` | 32768 | The most bytes of chunk text one read returns |
| `extract_text_cap` | 131072 | The most bytes of chunk text one extraction sends the model, `MIKOSHI_AGENT_EXTRACT_TEXT_CAP` |
| `event_text_cap` | 65536 | The most bytes of answer text a turn's event carries, at most 524288 |

`config.json` leaves `base_url` empty, and `config.local.json` sets it to the model gateway's agent
alias. The token is a secret, kept in the gitignored `secrets.json` or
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
