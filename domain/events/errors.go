package events

import "errors"

// ProblemUnknownCursor is the problem type of a read refused for its
// cursor, the type web-app-sdk's event adapter recognizes.
const ProblemUnknownCursor = "urn:standards-lab:problem:unknown-cursor"

var (
	// ErrValidation classifies a refused read: a type that is not an event
	// type go-messaging can filter on, an item id that is not a UUID, or a
	// start other than end.
	ErrValidation = errors.New("invalid event read")

	// ErrItemNotFound reports a read limited to an item that does not
	// exist.
	ErrItemNotFound = errors.New("the item does not exist")

	// ErrUnknownCursor classifies a read whose cursor the relay does not
	// know: one that is not a relay cursor, or one whose half of a stream
	// the service reads was taken in a stream since recreated or is past
	// the stream's last sequence.
	ErrUnknownCursor = errors.New("the relay does not know the cursor")

	// ErrBusy reports a read refused because the replica already serves
	// its most reads at once.
	ErrBusy = errors.New("the relay serves its most reads at once")

	// ErrNotReady reports a read refused because a stream it follows
	// cannot be described: the stream's broker is not connected, or the
	// stream is missing. It wraps the cause.
	ErrNotReady = errors.New("the event stream is not ready")
)
