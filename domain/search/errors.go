package search

import "errors"

var (
	// ErrValidation classifies a refused search: a malformed context id,
	// an empty query, a size out of bounds, or a filter the search does
	// not take or a value its field does not read.
	ErrValidation = errors.New("invalid search request")

	// ErrContextNotFound reports a search of a context that does not
	// exist.
	ErrContextNotFound = errors.New("the context does not exist")

	// ErrNoActiveSpace reports that no embedding space is active.
	ErrNoActiveSpace = errors.New("no embedding space is active")

	// ErrRankingFailed reports that the search's read-only transaction
	// failed: its opening or commit, a ranking, or the read of its hits'
	// occurrences. It wraps the cause.
	ErrRankingFailed = errors.New("the search's ranking failed")
)
