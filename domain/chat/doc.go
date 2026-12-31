// Package chat is the chat domain layer: the sessions a person chats with
// the agent in, each belonging to one context, served under
// /api/contexts/{id}/sessions as a create, a paged read of a context's
// sessions, beside one of every context's under /api/sessions and a search
// of what was said in them under /api/sessions/said, a read of one session
// with its turns, a save and unsave, a
// person's message and a person's decisions on an answer's pending calls,
// and the saving of a turn's answer as an analysis item, and the tool rules
// attached to contexts, served under /api/contexts/{id}/rules.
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
// which an answer in progress takes. No session is deleted for its age: it
// lasts until a person deletes it, or its context.
//
// [Service.Tools] builds the tools a session's agent calls, bound to the
// session's context and the session: search, the search service's search
// of the context's covered items; list, a page of those items; read, one
// covered item's metadata and its chunk texts in chunk order, capped at
// the policy's ReadTextCap bytes; history, a page of the events the
// service's event stream holds about a context of the subtree or an item
// the context covers, as they stand at the call, the content events whose
// SHA-256 is the content of such an item, the decisions in those
// contexts' sessions, and the deletions of the contexts and items that
// entered the scope in the stream, newest first, from after the latest
// database reset; extract, [Service.Extract] over covered items;
// start_subagent, an analysis over another context; and relay_to_subagent
// and stop_subagent, which message, resume, or stop a sub-agent. Each
// refuses an argument it does not take, a malformed or missing one, and an
// item outside the context with an error the loop sends the model;
// start_subagent defaults to ask, and the others to allow. Each search hit
// and read chunk in their outputs carries a handle, h1, h2, and on,
// numbered past the highest handle the session's items hold, so a handle
// is unique within the session; [Handles] resolves the handles in a
// session's stored items to their occurrences, on any replica.
//
// A person's message to a session is a POST of
// /api/contexts/{id}/sessions/{session}/messages with a JSON body,
// {"text": "..."}, answered through the agent configured in [Options].
// [Service.Begin] queues the message on the session, an id minted for it,
// in a transaction that locks the session's row, and takes the session's
// lease, on its row, for a holder it mints per answer, until the Lease
// from now: when no lease holds the session, or its lease has expired, as
// one a dead replica left does. While another answer's live lease holds
// it, the message stays queued, and the route answers 202 with the
// [QueuedMessage], its id, text, and queuing time. [Answer.Run] renews
// the lease ahead of each model call and, in the same transaction, takes
// the session's queued messages in the order they arrived, marking them
// with its holder so the session read leaves them out while it holds the
// lease; it adds them to the call's input after the previous call's tool
// outputs, announcing each with message_started, and stores them in the
// turn's input. A message leaves the queue only in the transaction that
// appends the turn holding it, which renews the lease first, so a holder
// that lost its lease appends nothing and no message is delivered twice
// on any replica. The first call takes the request's own message behind
// any an earlier answer left queued, as one whose stream dropped leaves
// the messages its call took, its own among them. When a call answers
// with no tool calls, Run renews the lease and reads the queue in one
// transaction: messages queued meanwhile start a further run of the loop
// on the same stream; an empty queue releases the lease in that
// transaction, and done follows. Since a message's queuing locks the same
// row first, a message sent as the answer ends is either read by that
// transaction or finds the lease released and takes it itself, so no
// message waits while no answer runs. An answer ending with error, or
// whose context ends, releases the lease against a context of its own and
// leaves the queue, the messages its unfinished call took still in it, to
// the session's next answer, which announces them again. Each completed
// model call is appended to the session as one turn, in one transaction;
// a model call its context stopped appends none. The session read lists
// the queued messages the answer holding the lease has not taken, and a
// session's queued messages are deleted with it.
//
// A message's body may name a sub-agent of the session, {"text": "...",
// "to": "..."}, by its child session's id; one that names no child of the
// session is a 404. The message queues on the session, under its one
// lease, naming the child. While the sub-agent runs, the route answers 202
// without taking the lease, and the sub-agent takes the message when its
// next model call reads its input, its first included, announced by a
// message_started that carries its id. While it is paused, the message is
// held for it: a plain one answers 202, and an interrupting one denies
// every pending call as an interrupting message to the main agent does,
// while the message stays held. Once the sub-agent has finished, stopped,
// or failed, the message is the main agent's, queued and taken as any
// other, and the model reads it after a note from the service, "(service)
// This message was sent to sub-agent <id>, which is <status>:", the stream
// sending message_redirected before its message_started. While the main
// agent waits only on its sub-agents, it takes plain messages as well as
// interrupting ones at once: a message queued on the replica that runs the
// answer wakes it, and the answer reads the queue every second while it
// waits, for a message another replica queued.
//
// Each append emits one event, [ChatTurnCommitted],
// mikoshi.chat.turn.committed, through the [Recorder] the composition
// root injects, in the transaction that writes the turn, so a model call
// that is cancelled or fails emits none, and an answer that fails after
// some of its calls has emitted theirs. Its subject is the session's
// context's id, and its data, [TurnCommittedData], the session's id, the
// call's duration in milliseconds, its token [Usage], the served model,
// the root of the agent endpoint's /v1/models entry for the policy's
// Model, looked up once per process and the response's model when the
// entry has none or the list cannot be read, the names of the tools it
// called, its citations, and its answer text, cut to the policy's
// EventTextCap bytes with a flag that says so. Each carries the request's
// correlation id.
//
// The route answers 200 with a server-sent event stream, each event's
// name its type and its data one JSON object, in this order:
//
//   - message_redirected, {"agent": "...", "status": "..."}: the next
//     message_started's message was sent to the sub-agent named, which is
//     finished, stopped, or failed, so the main agent takes it.
//   - message_started, {"id": "...", "text": "..."}: a person's message
//     the answer takes, ahead of the model call it is added to, once per
//     message taken, with "agent" when a sub-agent takes it.
//   - text_delta, {"delta": "..."}: text the model's answer appends.
//   - tool_call, {"call_id": "...", "name": "...", "arguments": "..."}:
//     a tool call, its arguments the JSON text the model wrote, before
//     the tool runs.
//   - subagent_started, {"agent": "...", "call_id": "...", "target":
//     "...", "name": "..."}: a start_subagent call started its sub-agent,
//     or a relay_to_subagent call resumed one, the agent its child
//     session's id, before the call's tool_result.
//   - tool_result, {"call_id": "...", "name": "...", "output": "..."}:
//     the call's output, the tool's JSON or {"error": "..."}.
//   - turn_committed, {"call": 1, "citations": [...]}: a model call's
//     turn appended, with its place in the answer and its citations, each
//     {"handle": "h3", "occurrences": [...]}, each occurrence the item, the
//     source kind, the chunk's key, and the span, as search's hits carry
//     them.
//   - subagent_paused, {"agent": "...", "interactions": [...]}: a
//     sub-agent stopped at calls a policy asks a person to decide, which
//     pauses it alone, its calls listed as interaction_required lists
//     them.
//   - subagent_finished, {"agent": "...", "status": "...", "item_id":
//     "..."}: a sub-agent ended, finished, stopped, or failed, item_id its
//     analysis, present only when it finished.
//   - done, {}: the answer ended with a model call that called no tools
//     and no sub-agent runs.
//   - interaction_required, {"interactions": [...]}: the answer stopped
//     for the person's decision on the calls listed.
//   - error, {"reason": "...", "message": "..."}: the answer ended
//     otherwise, the reason one of max_calls, model_error, lease_lost,
//     shutdown, or internal, and the message for a person.
//
// Text deltas, tool calls, and tool results repeat for each model call,
// each call ending with its turn_committed, and done,
// interaction_required, or error comes last. A sub-agent's own text_delta,
// tool_call, tool_result, and turn_committed events carry "agent", its
// id, and interleave with the main agent's while it runs; the stream's
// events are sent one at a time.
// A further run of the loop, for messages queued after a call answered
// with no tool calls, starts with their message_started events and numbers
// its calls from 1 again, with its own most model calls.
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
// Each turn records the served model its event names. [Service.SaveAnswer],
// a POST of /api/contexts/{id}/sessions/{session}/analyses with a
// [SaveAnswer] body, {"seq": 2, "name": "..."}, saves the answer text of
// the session's turn numbered seq, byte for byte, as a text/markdown
// analysis item named answer-<seq>.md unless a name is given, through the
// items service, answering 201 with the item and a Location under
// /api/items. Its origin is the context, the session, the turn's number,
// the person's messages since the previous answer ended, the policy's
// system prompt, the turn's served model, and the turn's citations, so a
// client resolves the answer's marks from the origin alone. Saving
// changes neither the session's saved flag nor its last activity.
//
// [Service.Extract] is an extraction, which needs no session and has no
// route: given a context, a session id its origin keeps, a name, an
// instruction, a JSON Schema whose type is object, and covered items, it
// reads the items' chunk texts, each item's in chunk order, at most the
// policy's ExtractTextCap bytes in all, and calls the model once with
// them and the instruction, its output held to the schema by go-ai's
// strict JSON Schema format. Output that decodes as a JSON object is
// saved, through the items service, as an application/json analysis item
// whose origin is the context, the session, no turn, the instruction,
// the schema, the served model, and one citation per chunk sent, h1, h2,
// and on, each the chunk's occurrence as read reports it. The extract
// tool calls it with its session and outputs the new item's id and its
// JSON; the analysis is saved while the tool runs, with no approval, and
// stands whatever becomes of the answer. An item outside the context, an
// item with no chunks, a malformed argument or schema, and output that is
// not a JSON object save nothing, each an error output the model reads.
//
// A call the policy asks a person to decide stops the answer: the model
// call's other calls run, and the turn is appended with each pending
// call stored in its transaction, its id minted, under the session, the
// turn, its call id, tool, and arguments; the lease is released, and the
// stream ends with interaction_required, {"interactions": [{"id": "...",
// "call_id": "...", "agent": null, "name": "...", "arguments": "..."}]},
// agent the id of the sub-agent that asks, or null for the main agent.
// The session read lists the pending calls as pending. A pending call
// outlives a restart, on any replica, and is deleted with its session.
// While calls are pending, a message answers 202 and stays queued. A
// person responds with a POST of
// /api/contexts/{id}/sessions/{session}/decisions with a [Decisions]
// body, {"decisions": [{"id": "...", "decision": "approve", "note":
// "...", "always": false}]}, one decision per pending call, approve or
// deny, naming it by id, by call_id, or by both; a response that leaves
// a pending call undecided is refused whole, and nothing resumes.
// [Service.Resume] takes the session's lease and the route answers 200
// with the resumed answer's stream, its events and endings the message
// route's: each decided call's tool_result, an approved call run unless
// the policy now denies it and a denied one's output {"error": "the
// person denied the call", "note": "..."}, then turn_committed with call
// 0 for the turn holding their outputs, and the answer goes on, stopping
// again at the next ask. That turn's transaction records each call's
// decision, the response's id, the time, and the request's id, writes an
// always approval's allow rule at the session's context, on the tool's
// permission key and the call's value of it, or on the whole tool when
// it declares none, and emits one [ChatInteractionDecided],
// mikoshi.chat.interaction.decided, its subject the session's id and its
// data, [InteractionDecidedData], each call's interaction, tool,
// decision, and rule, never its arguments, beside the turn's
// ChatTurnCommitted, with no served model; a response whose approved
// calls' tools all suspend them again appends no turn, and records its
// decisions in a transaction of their own. Decisions that do not decide
// each pending call exactly once, a call_id that two pending calls
// share, an approval of a call whose call_id another call in the same
// turn of its agent has, pending or already run, a decision other than
// approve or deny, and always on a denial are a 400; a session with
// nothing pending, or whose lease another answer holds, a 409.
//
// The start_subagent tool takes a target context, by id or by its path of
// names from the root, an instruction, and a name. Its normalizing step
// resolves the target to its id through the contexts service before the
// policy check, so stored rules, which name context ids, match, and an
// unknown target is an error output; its permission key is the target, so
// allow and deny rules on it pre-authorize or refuse targets. An allowed
// or approved call starts a sub-agent in a child session and answers at
// once, {"subagent_id": "...", "target": "...", "name": "...", "status":
// "running"}, the id the child session's, while the sub-agent runs in the
// background, within the answer's request, through sdk/agent's background
// tasks. A child session is a session under the target context naming its
// parent session, the call, and the parent's turn holding it, one per
// call, left out of the context's session list and of every session route,
// never reclaimed of its own, and deleted with its parent by cascade; its
// row also holds the analysis's name, its status, running, paused,
// finished, stopped, or failed, the analysis item it saved, and when it
// started and ended, and the parent's session read lists every child in
// start order as children, each a [Child]. The answer's sub-agents run at
// once, at most the policy's MaxSubagents running: a start beyond them is
// refused with an error output naming the limit and the running children's
// ids. A paused sub-agent holds no slot, and the refusal leaves it out.
// The sub-agent runs under the same agent settings and system prompt, the
// instruction its one message, with only search, list, read, and history
// over the target, so it starts no sub-agent of its own, its handles
// numbered within its own session, and each of its calls decided by
// [Service.Policy] for the target. Its model calls append turns to the
// child session in transactions that renew the parent's lease, and emit no
// ChatTurnCommitted: the analysis's ItemCreated stands for them. Once it
// answers, the answer is saved as a text/markdown analysis named by the
// tool's name, placed in the target when the target is explicit, its
// origin the session's context, the target, the parent session, the served
// model, the instruction, the system prompt, the citations resolved over
// the child session's items, the approval's decision id, time, and request
// id, absent when a rule allowed the call, and the child session's id as
// subagent_session_id, and the child is finished, its row holding the
// analysis. A sub-agent that fails saves nothing, and the child is failed.
// When a sub-agent ends, the main agent receives, ahead of its next model
// call, a user message from the service holding one JSON object, the
// child's subagent_id, target, name, status, and item_id and content, or
// error for a child that failed or was stopped; results that arrive
// together come in one call. When the main agent answers with no tool
// calls while sub-agents run, the answer waits for their results, each
// wake counting toward the most model calls, and ends only once none runs.
// A call whose target, resolved again on resume, names another context
// than the one approved is refused with an error output. The main agent's
// system prompt is the policy's Instructions followed by a paragraph that
// tells it how sub-agents work and how many run at once.
//
// A sub-agent whose call a policy asks a person to
// decide pauses alone, its pending calls stored under its child session:
// the child is paused, the stream sends subagent_paused, and the main
// agent and the other sub-agents go on, the paused sub-agent's slot free
// for another. Once nothing runs, the answer ends with
// interaction_required, listing the main agent's own pending calls, then
// each paused sub-agent's, in the order the children were created, each
// call id the start_subagent call's that started it, a slash, and the
// sub-agent's own, such as c1/k1. The session read lists them as pending,
// and a message to the main agent answers 202 and stays queued. The
// decisions route decides them all: its answer records every decision in
// one transaction, the main agent's decided turn's when the main agent had
// calls pending, marking each decided sub-agent with the response's id,
// and resumes the paused sub-agents within the answer as running children
// of it, oldest first, up to the free slots, each after subagent_started,
// the child's own decided turn numbered 0, then the messages held for it,
// then its model calls, its answer saved as the first run's would have
// been, under the run's instruction and the original call's approval. A
// decided sub-agent with no free slot stays paused with its decisions
// recorded, waiting for a slot rather than a person: the session read
// lists its decided calls as pending, each with its decision, after the
// calls that wait on a person, and neither interaction_required, the
// decisions route, nor an interrupting message takes them up again. No
// sub-agent fails for want of a slot. Ahead of each of its model calls,
// the first among them, an answer resumes the sub-agents that wait for a
// slot, those decided earliest first, into the slots then free, so a
// running sub-agent's end frees its slot for one at the main agent's next
// model call; and once nothing runs, an answer that still has sub-agents
// waiting, and whose main agent waits on no person, starts them rather
// than settling. Any message's answer, or the next decisions', resumes
// those an answer left waiting. The main agent resumes
// with its own decisions, or, with none, waits for its sub-agents' results
// before its first model call. Results of sub-agents that ended after the
// main agent's last model call, when the answer stopped for a decision,
// stay held, each apart, and are delivered ahead of the resumed answer's
// first model call. An interrupting message, to the main agent or
// to a paused sub-agent, denies every pending call, the sub-agents'
// among them, with its text as the note, and the sub-agents go on.
//
// Each run's result is held for the main agent in the transaction that
// ends the run, each result apart, so a child that ends more than once
// before the main agent takes its results holds each, until the
// transaction that appends the main agent's turn taking it deletes it,
// whether the answer running it delivers it or a later one does.
//
// A disconnect or a shutdown cancels the answer's running sub-agents,
// which record nothing. The session's next answer marks each child it
// finds still running stopped, holding its result, a JSON object as a
// sub-agent's result is, its status stopped and its error naming the cut,
// and delivers every result held on the session's children ahead of its
// first model call, before the messages it takes: those of cut-off
// sub-agents, and those of sub-agents that ended before an answer was cut
// off, ended with an error, or stopped for a decision, without delivering
// them; the transaction that appends that call's turn deletes them, so
// each is delivered once.
//
// The main agent alone holds relay_to_subagent and stop_subagent, which
// take a sub-agent's id, {"subagent_id": "..."}, the relay with a text;
// a relay answers at once, a stop once the stopped sub-agent has ended, and
// an id that names no child of the session is an error output naming it. A relay to a running sub-agent queues the text
// on the session for it, as a message sent to it is queued, and answers
// {"subagent_id": "...", "status": "running", "queued": true}; one to a
// paused sub-agent queues it as held, its status paused. A relay to a
// sub-agent that finished, stopped, or failed resumes it from its child
// session's turns, the text its next message, with the most model calls
// afresh: the resume counts toward MaxSubagents, a paused sub-agent is
// resumed by the decisions route alone, a sub-agent whose turns end at a
// call that waits on a person's decision does not resume, and the
// rules on start_subagent's target are checked again over the target, the
// relayed text, and the name, so a deny refuses it with an error output.
// Anything short of a deny, an ask among it, lets it resume under the
// original call's approval, the decision of the person's response that
// approved the start, read from the parent's interaction holding the
// call, or none when a rule allowed the start. The child runs again from
// now, its end cleared, it is listed in its first start's place, and the
// call answers as a start does, after subagent_started. Its answer is
// saved as a new analysis, placed as the first was, its origin's
// instruction the relayed text, its approval the original call's, and its
// continues the analysis the child last saved, absent when it saved none;
// the child's row then holds the new analysis. A run that saves nothing
// keeps the analysis an earlier run saved. A stop cancels a running
// sub-agent, which saves nothing and ends stopped, sending
// subagent_finished, and answers {"subagent_id": "...", "status":
// "stopped"} once it has ended, so its stopped result reaches the main
// agent ahead of the main agent's next model call; stopping a sub-agent that
// is not running, or that is already saving its answer, is an error
// output.
//
// A context's tool rules decide the agent's tool calls in the sessions of
// its subtree. A rule names a tool, an effect, allow, deny, or ask, and,
// to match only some calls, an argument the tool declares with its
// values. The rules are served under /api/contexts/{id}/rules: a GET
// answers [ContextRules], the context's own rules and, read-only, those it
// inherits from its ancestors, each naming its context; a POST with a
// [CreateRule] body adds a rule, answering 201 with the [Rule] and its
// Location; and a DELETE of /api/contexts/{id}/rules/{rule} removes one,
// answering 204. A GET of /api/tools answers [ToolList], the tools a rule
// may name, each a [ToolInfo] with its default and its permission key, in
// the order the agent is given them. A rule is never updated, and is
// deleted with its context by cascade. Each add and removal emits
// [ChatRuleAdded], mikoshi.chat.rule.added, or [ChatRuleRemoved],
// mikoshi.chat.rule.removed, in its transaction, its subject the context's
// id and its data the rule, [RuleData]. [Service.Policy] decides each call
// of an answer by one walk of the session's context's path to the root:
// a matching deny anywhere on the path wins, then the nearest context with
// a matching rule decides, a rule on an argument and its values over a
// whole-tool rule and ask over allow at equal specificity, then the tool's
// default.
//
// The package's API:
//
//   - [Service], built by [New] over the contexts, items, and search
//     services, a [Recorder], and go-messaging's History under
//     [Options]: the layer's operations, one per endpoint, the
//     agent.Store's Items and Append,
//     [Service.Tools], [Service.ToolList], [Service.Policy],
//     [Service.Begin], [Service.Resume], [Service.SaveAnswer], and
//     [Service.Extract].
//   - [Answer], from [Service.Begin] or [Service.Resume]: one answer to a
//     message or to a response, its [Answer.Run] and [Answer.Release].
//   - [SendMessage]: the message route's input.
//   - [Decisions] and [Decision], whose decision is DecisionApprove or
//     DecisionDeny: the decisions route's input; [Interaction]: a call
//     pending a decision.
//   - [SaveAnswer]: the save route's input.
//   - [CreateRule]: the rules route's input; [Rule] and [ContextRules]:
//     a rule and a context's rules as the read presents them; [ToolList]
//     and [ToolInfo]: the agent's tools as the tools read presents them.
//   - [Extract] and [Extraction]: an extraction's input and result.
//   - [Event], the stream's events, named by EventMessageStarted,
//     EventTextDelta, EventToolCall, EventToolResult, EventTurnCommitted,
//     EventSubagentStarted, EventSubagentPaused, EventSubagentFinished,
//     EventDone,
//     EventInteractionRequired, and EventError, with their data,
//     [MessageStarted], [TextDelta], [ToolCall], [ToolResult],
//     [TurnCommitted] with its [Citation] list, [SubagentStarted],
//     [SubagentPaused], [SubagentFinished], [Done],
//     [InteractionRequired], and [Failure], whose [Reason] is one of
//     ReasonMaxCalls, ReasonModelError, ReasonLeaseLost, ReasonShutdown,
//     and ReasonInternal.
//   - [Handles]: the handles in a session's items, each with its
//     occurrences.
//   - [ChatTurnCommitted]: the event each append emits, with its data,
//     [TurnCommittedData], and its [Usage].
//   - [ChatSessionCreated], [ChatSessionRenamed], and
//     [ChatSessionDeleted]: the events a person's create, rename, and
//     deletion of a session emit, with their data, [SessionData] and
//     [SessionDeletedData].
//   - [ChatRuleAdded] and [ChatRuleRemoved]: the events the rules'
//     edits emit, with their data, [RuleData].
//   - [ChatInteractionRequired]: the event a session emits as it begins to
//     wait on a person's decision, its own calls' or a sub-agent's, with
//     its data, [InteractionRequiredData], and its [RequiredCall] list.
//   - [ChatInteractionDecided]: the event a response emits, with its
//     data, [InteractionDecidedData], and its [DecidedCall] list.
//   - [Recorder]: the recorder the layer emits its events through.
//   - [Routes] and [ToolRoutes]: the route groups the composition root
//     mounts.
//   - [Session], [Turn], [QueuedMessage], [Child], and [Transcript]: the
//     read shapes, a session, one of its turns, a message queued to it, a
//     child session with its [ChildStatus], one of ChildRunning,
//     ChildPaused, ChildFinished, ChildStopped, and ChildFailed, and a
//     session with its turns, queued messages, pending calls, and
//     children.
//   - [Items]: a list of go-ai protocol items with its JSON encoding, a
//     turn's stored and presented form.
//   - [ErrValidation]: a refused input, a 400.
//   - [ErrContextNotFound], [ErrSessionNotFound], [ErrRuleNotFound], and
//     [ErrTurnNotFound]: an unknown context, an unknown session or one of
//     another context, an unknown rule or one of another context, and a
//     turn the session does not hold, each a 404.
//   - [ErrNothingPending] and [ErrSessionBusy]: a response to a session
//     with no pending call, and a response to one whose lease another
//     answer holds, or its deletion, each a 409.
//   - [ErrExtractionOutput]: an extraction's output that is not a JSON
//     object.
//   - [ErrNoAgent]: a message, decisions, or an extraction while no
//     agent is configured; a message's and decisions' are a 503.
package chat
