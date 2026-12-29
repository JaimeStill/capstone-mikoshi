package chat

import "errors"

var (
	// ErrValidation classifies a refused input: a malformed id, a message's
	// malformed sub-agent id, a read that names a sort or a filter, an empty
	// message, a saved answer's turn number below 1 or turn with no answer
	// text, or an extraction's malformed argument, uncovered item, or item
	// with no chunks, or a rule naming an unknown tool, an argument its tool
	// does not declare, an effect other than allow, deny, or ask, or an
	// argument with no values, or a response that does not decide each
	// pending call exactly once, names a decision other than approve or deny,
	// asks always on a denial, or asks always for a call that names no value
	// of its tool's permission key.
	// Wrapped with the reason, it reaches the wire as a 400's detail.
	ErrValidation = errors.New("invalid chat request")

	// ErrContextNotFound reports a session created or read, or a rule
	// added or read, under a context that does not exist, a 404.
	ErrContextNotFound = errors.New("the context does not exist")

	// ErrSessionNotFound reports a session that does not exist, or does
	// not belong to the context named with it, a 404.
	ErrSessionNotFound = errors.New("the session does not exist")

	// ErrSubagentNotFound reports a message sent to a sub-agent, or a read
	// of a sub-agent's transcript, whose id names no child session of the
	// session, a 404.
	ErrSubagentNotFound = errors.New("the sub-agent does not exist")

	// ErrRuleNotFound reports a rule that does not exist, or is not
	// attached to the context named with it, a 404.
	ErrRuleNotFound = errors.New("the rule does not exist")

	// ErrSaidTooLong reports a search of what was said that the database
	// ended at the policy's SaidLimit, a 504.
	ErrSaidTooLong = errors.New("the search took too long and was ended")

	// ErrNothingPending reports a response to a session that holds no
	// call pending a decision, a 409.
	ErrNothingPending = errors.New("the session holds no call awaiting a decision")

	// ErrSessionBusy reports a response to a session, or its deletion,
	// while another answer holds its lease, a 409: a decision cannot wait
	// in the queue, and an answer's session stays until it ends.
	ErrSessionBusy = errors.New("another answer holds the session")

	// ErrTurnNotFound reports a saved answer's turn that the session does
	// not hold, a 404.
	ErrTurnNotFound = errors.New("the turn does not exist")

	// ErrExtractionOutput reports an extraction whose model output is not
	// a JSON object, so nothing is saved.
	ErrExtractionOutput = errors.New("the extraction's output is not a JSON object")

	// ErrNoAgent reports a message sent, decisions sent, or an extraction
	// asked for while no agent is configured; a message's and decisions'
	// are a 503.
	ErrNoAgent = errors.New("no agent is configured")
)

var errLeaseLost = errors.New("the answer no longer holds the session's lease")
