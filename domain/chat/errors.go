package chat

import "errors"

var (
	// ErrValidation classifies a refused input: a malformed id, a read
	// that names a sort or a filter, or an empty message. Wrapped with the reason, it reaches
	// the wire as a 400's detail.
	ErrValidation = errors.New("invalid chat request")

	// ErrContextNotFound reports a session created or read under a context
	// that does not exist, a 404.
	ErrContextNotFound = errors.New("the context does not exist")

	// ErrSessionNotFound reports a session that does not exist, or does
	// not belong to the context named with it, a 404.
	ErrSessionNotFound = errors.New("the session does not exist")

	// ErrSessionBusy reports a message to a session another answer holds
	// the live lease of, a 409.
	ErrSessionBusy = errors.New("another answer holds the session")

	// ErrNoAgent reports a message sent while no agent is configured, a
	// 503.
	ErrNoAgent = errors.New("no agent is configured")
)

var errLeaseLost = errors.New("the answer no longer holds the session's lease")
