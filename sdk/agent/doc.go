// Package agent is an agent loop over go-ai's model client: it answers a session by calling the
// model with the session's items, a system prompt, and tools, running the tools the model calls,
// and calling the model again with their outputs until the model answers without calling one. It
// streams each model call through ai.Client.GenerateStream, folding it with a
// protocol.Accumulator, and lets its caller watch the stream, the tool calls and their results,
// and each completed model call, and add items, such as queued messages, ahead of each call.
//
// Each tool call the model makes is checked against a policy before it runs: allowed, it runs;
// denied, the model reads an error in its place; asked, the answer stops once the model call's
// other calls have run, and returns the calls awaiting a person's decision. A resume takes one
// decision per pending call, checks the policy again, runs the approved calls, sends the denied
// ones an error, and goes on. A tool may also suspend its call, leaving it without an output while
// it waits on a decision of its own, and the answer stops as at an ask; a resume approving the call
// runs the tool again. A session's stored items are all a resume needs.
//
// A tool may start background work as a task: its call answers at once, and the items the work
// returns are added ahead of the next model call, the items of every task that ended by then
// together. When the model answers without calling a tool while tasks run, the loop waits for a
// task's end or a wake from its caller, then calls the model again, each such call counting
// toward the answer's most model calls; a wake lets the caller add items, such as a queued
// message, while the loop waits. The answer ends once no task runs, and a task that ends with no
// items wakes nothing. A caller's hook may start tasks too, and an answer may begin by waiting on
// tasks it starts before any model call. A start beyond the answer's most tasks is refused, and
// cancelling the answer cancels every task.
//
// The package imports go-ai and the standard library alone, and is shaped to graduate into go-ai
// as its agent loop.
//
// Its exported identifiers:
//
//   - [Loop] answers a session with a client, a model, a system prompt, tools, a policy, its most
//     model calls and tasks, a wake channel, and the caller's hooks.
//   - [Loop.Run] runs the loop over a session's items and returns its [Result].
//   - [Loop.Resume] continues a stopped session with a [Decision] per pending call.
//   - [Loop.Await] starts an answer's tasks and waits on them before its first model call.
//   - [Result] is how an answer ended: its last response, the calls awaiting a decision, the
//     suspended calls, and the items of the tasks that ended after its last model call.
//   - [Pending] is a call awaiting a decision; [Decision] approves or denies one.
//   - [Tool] is a function the model may call: name, description, parameters, its run, and its
//     permission key, normalizing step, and default effect.
//   - [Turn] is one completed model call: the items added before it, its output, its tools'
//     outputs, its pending and suspended calls, usage, served model, and time taken.
//   - [Turn.Items] returns a turn's items in session order.
//   - [Policy] decides a [Call]'s [Effect]: [Allow], [Deny], or [Ask]; [Effect.Valid] checks one.
//   - [Call.Value] returns a call's value of an argument.
//   - [PolicyFunc] is a function that is a Policy.
//   - [Rule] sets the effect of a tool's calls, or of those whose argument has one of its values;
//     [Rule.Matches] reports whether it applies to a call.
//   - [Rules] is a rule set and a Policy: deny, then the more specific rule (one on an argument
//     and its values over a whole-tool rule), then ask, then allow, then the tool's default.
//   - [Store] loads a session's items and appends a turn to it.
//   - [ErrMaxCalls] is the error an answer ends with at its most model calls.
//   - [ErrPending], [ErrNothingPending], and [ErrDecisions] are the errors of a run over a stopped
//     session, a resume of one that isn't, and decisions that don't decide each pending call once.
//   - [ErrSuspend] is the error a tool's run returns to suspend its call; [CallID] returns the id
//     of the call a tool's run serves.
//   - [Start] starts a background task from a tool's run or a hook; [ErrTaskLimit] is the error it
//     returns beyond the answer's most tasks.
package agent
