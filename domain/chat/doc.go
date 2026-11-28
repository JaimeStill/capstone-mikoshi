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
// The package's API:
//
//   - [Service], built by [New] over the contexts service: the layer's
//     operations, one per endpoint, and the agent.Store's Items and
//     Append.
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
package chat
