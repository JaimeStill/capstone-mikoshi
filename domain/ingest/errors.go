package ingest

import "errors"

var (
	// ErrNoRecord reports a retry of an item whose content has no ingest
	// record under the service's profile, a 404.
	ErrNoRecord = errors.New("the item's content has no ingest record")

	// ErrNotRetryable reports a retry of an ingest that is pending,
	// running, or completed, a 409: only a failed, cancelled, or
	// incomplete ingest is retried.
	ErrNotRetryable = errors.New("only a failed, cancelled, or incomplete ingest is retried")

	errNotRecorded = errors.New("ingest: the content is held but its submission is not recorded")
	errFollowEnded = errors.New("ingest: the job's follow ended before the job did")
	errUnresolved  = errors.New("ingest: a batch came before its attempt's started event")
)
