// Package chat is the chat domain layer: the sessions a person chats with
// the agent in, each belonging to one context, served under
// /api/contexts/{id}/sessions as a create, a paged read of a context's
// sessions, a read of one session with its turns, and a save and unsave.
// The service is also the session store the agent loop reads a session's
// items from and appends each committed model call to, sdk/agent's Store
// over PostgreSQL.
//
// A session is deleted with its context, by cascade, when the context or
// the subtree above it is deleted. It holds its turns in the order they
// were appended, one per committed model call, each holding the call's
// items, the items added ahead of it, its output, and its tools' outputs,
// as one JSON array in the shape of Open Responses' items ([Items]). An
// append moves the session's last activity and locks its row in the
// transaction that writes the turn, so appends to one session commit one
// after another. Every state is in PostgreSQL, so any replica serves any
// session. A session's row also holds a lease, its holder and its expiry,
// which an answer in progress takes. A session left idle past the
// sessions' reclaimer's age, neither saved nor under a lease that has not
// expired, is deleted with its turns by the [Reclaimer] go-database's
// sweeper runs.
//
// [Service.Tools] builds the tools a session's agent calls, bound to the
// session's context: search, the search service's search of the
// context's covered items; list, a page of those items; and read, one
// covered item's metadata and its chunk texts in chunk order, capped at
// the policy's ReadTextCap bytes. Each refuses an argument it does not
// take, a malformed or missing one, and an item outside the context with
// an error the loop sends the model, and none needs approval. Each search
// hit and read chunk in their outputs carries a handle, h1, h2, and on,
// numbered past the highest handle the session's items hold, so a handle
// is unique within the session; [Handles] resolves the handles in a
// session's stored items to their occurrences, on any replica.
//
// A person's message to a session is a POST of
// /api/contexts/{id}/sessions/{session}/messages with a JSON body,
// {"text": "..."}, answered through the agent configured in [Options].
// [Service.Begin] takes the session's lease, on its row, for a holder it
// mints per answer, until the Lease from now: when no lease holds the
// session, or its lease has expired, as one a dead replica left does.
// While another answer's live lease holds it, the message is refused
// with [ErrSessionBusy], a 409. [Answer.Run] renews the lease ahead of
// each model call and releases it when the answer ends, whether it ends
// with done or error, or its context ends, the release against a context
// of its own. Each completed model call is appended to the session as one
// turn, in one transaction; a model call its context stopped appends
// none.
//
// Each append emits one event, [ChatTurnCommitted],
// mikoshi.chat.turn.committed, through the [Recorder] the composition
// root injects, in the transaction that writes the turn, so a model call
// that is cancelled or fails emits none, and an answer that fails after
// some of its calls has emitted theirs. Its subject is the session's
// context's id, and its data, [TurnCommittedData], the session's id, the
// call's duration in milliseconds, its token [Usage], the model that
// answered, the names of the tools it called, its citations, and its
// answer text, cut to the policy's EventTextCap bytes with a flag that
// says so. Each carries the request's correlation id.
//
// The route answers 200 with a server-sent event stream, each event's
// name its type and its data one JSON object, in this order:
//
//   - message_started, {"text": "..."}: the person's message the answer
//     takes, ahead of the first model call.
//   - text_delta, {"delta": "..."}: text the model's answer appends.
//   - tool_call, {"call_id": "...", "name": "...", "arguments": "..."}:
//     a tool call, its arguments the JSON text the model wrote, before
//     the tool runs.
//   - tool_result, {"call_id": "...", "name": "...", "output": "..."}:
//     the call's output, the tool's JSON or {"error": "..."}.
//   - turn_committed, {"call": 1, "citations": [...]}: a model call's
//     turn appended, with its place in the answer and its citations, each
//     {"handle": "h3", "occurrences": [...]}, each occurrence the item, the
//     source kind, the chunk's key, and the span, as search's hits carry
//     them.
//   - done, {}: the answer ended with a model call that called no tools.
//   - error, {"reason": "...", "message": "..."}: the answer ended
//     otherwise, the reason one of max_calls, model_error, lease_lost,
//     shutdown, or internal, and the message for a person.
//
// Text deltas, tool calls, and tool results repeat for each model call,
// each call ending with its turn_committed, and done or error comes last.
// The model cites a passage by writing its handle in square brackets in
// its answer, [h3], or [h3, h5] for several, as the default system prompt
// tells it; a turn's citations are the handles its answer text cites, in
// the order it first cites them, each resolved with [Handles] over the
// session's items and the turn's own, and a handle no tool in the session
// returned is dropped. A client that disconnects ends the answer: its
// model call is cancelled, and no event follows. When the service shuts
// down, the model call is cancelled, the stream ends with an error event,
// reason shutdown, and the handler returns.
//
// The package's API:
//
//   - [Service], built by [New] over the contexts, items, and search
//     services and a [Recorder] under [Options]: the layer's operations,
//     one per endpoint, the agent.Store's Items and Append,
//     [Service.Tools], and [Service.Begin].
//   - [Answer], from [Service.Begin]: one answer to a message, its
//     [Answer.Run] and [Answer.Release].
//   - [SendMessage]: the message route's input.
//   - [Event], the stream's events, named by EventMessageStarted,
//     EventTextDelta, EventToolCall, EventToolResult, EventTurnCommitted,
//     EventDone, and EventError, with their data, [MessageStarted],
//     [TextDelta], [ToolCall], [ToolResult], [TurnCommitted] with its
//     [Citation] list, [Done], and [Failure], whose [Reason] is one of
//     ReasonMaxCalls, ReasonModelError, ReasonLeaseLost, ReasonShutdown,
//     and ReasonInternal.
//   - [Handles]: the handles in a session's items, each with its
//     occurrences.
//   - [ChatTurnCommitted]: the event each append emits, with its data,
//     [TurnCommittedData], and its [Usage].
//   - [Recorder]: the recorder the layer emits its events through.
//   - [Routes]: the route group the composition root mounts.
//   - [Session], [Turn], and [Transcript]: the read shapes, a session, one
//     of its turns, and a session with its turns.
//   - [Items]: a list of go-ai protocol items with its JSON encoding, a
//     turn's stored and presented form.
//   - [Reclaimer], from [Service.Reclaimer]: the idle sessions'
//     go-database sweep.Reclaimer.
//   - [ErrValidation]: a refused input, a 400.
//   - [ErrContextNotFound] and [ErrSessionNotFound]: an unknown context,
//     and an unknown session or one of another context, each a 404.
//   - [ErrSessionBusy]: a message to a session another answer holds, a
//     409; and [ErrNoAgent]: a message while no agent is configured, a
//     503.
package chat
