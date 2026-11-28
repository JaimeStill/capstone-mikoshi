// Package agent is an agent loop over go-ai's model client: it answers a session by calling the
// model with the session's items, a system prompt, and tools, running the tools the model calls,
// and calling the model again with their outputs until the model answers without calling one. It
// streams each model call through ai.Client.GenerateStream, folding it with a
// protocol.Accumulator, and lets its caller watch the stream, the tool calls and their results,
// and each completed model call, and add items, such as queued messages, ahead of each call.
//
// The package imports go-ai and the standard library alone, and is shaped to graduate into go-ai
// as its agent loop.
//
// Its exported identifiers:
//
//   - [Loop] answers a session with a client, a model, a system prompt, tools, and its most model
//     calls, and the caller's hooks.
//   - [Loop.Run] runs the loop over a session's items and returns the answer's response.
//   - [Tool] is a function the model may call: name, description, parameters, and its run.
//   - [Turn] is one completed model call: the items added before it, its output, its tools'
//     outputs, usage, served model, and time taken.
//   - [Turn.Items] returns a turn's items in session order.
//   - [Store] loads a session's items and appends a turn to it.
//   - [ErrMaxCalls] is the error an answer ends with at its most model calls.
package agent
