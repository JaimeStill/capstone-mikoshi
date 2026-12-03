package ingest

import (
	"errors"
	"fmt"
)

var (
	// ErrNoRecord reports a retry of an item whose content has no ingest
	// record under the service's profile, a 404.
	ErrNoRecord = errors.New("the item's content has no ingest record")

	// ErrNotRetryable reports a retry of an ingest that is pending,
	// running, or completed, a 409 carrying the state: only a failed,
	// cancelled, or incomplete ingest is retried. A [StateError] unwraps to
	// it.
	ErrNotRetryable = errors.New("only a failed, cancelled, or incomplete ingest is retried")

	errNotRecorded = errors.New("ingest: the content is held but its submission is not recorded")
	errFollowEnded = errors.New("ingest: the job's follow ended before the job did")
	errUnresolved  = errors.New("ingest: a batch came before its attempt's started event")
)

// StateError reports a retry refused because the ingest is in State,
// which a retry does not take. It unwraps to [ErrNotRetryable].
type StateError struct {
	State State
}

// Error names the state the ingest is in.
func (e *StateError) Error() string {
	return fmt.Sprintf("%v: the ingest is %s", ErrNotRetryable, e.State)
}

// Unwrap returns [ErrNotRetryable].
func (e *StateError) Unwrap() error { return ErrNotRetryable }
