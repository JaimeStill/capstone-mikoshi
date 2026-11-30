package ingest

import (
	"context"

	"github.com/standards-lab/sqlate"
)

// Claim records, in the submission's transaction, that the consumer is
// handling the mikoshi.item.created event it was bound to, and reports
// whether this is the first time: go-messaging's Claim, which the
// composition root's consumer hands [Service.Submit].
type Claim = func(ctx context.Context, tx *sqlate.Tx) (first bool, err error)
