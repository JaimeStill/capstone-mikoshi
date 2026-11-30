package ingest

import (
	"context"
	"embed"

	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
)

//go:embed statements/*.sql
var files embed.FS

type store struct {
	db       *data.Database
	stmts    *query.Statements
	findRows query.Rows[Record]
	create   query.Statement
}

func newStore(db *data.Database) *store {
	stmts := db.Catalog.MustCompile(files, "statements", db.Dialect())
	s := &store{
		db:       db,
		stmts:    stmts,
		findRows: stmts.Statement("find").Scan(query.Scanner[Record]()),
		create:   stmts.Statement("create"),
	}
	db.Register("ingest", stmts, s)
	return s
}

// Verify prepares every statement against the live schema over sess,
// making the store a query.Verifier.
func (s *store) Verify(ctx context.Context, sess sqlate.Session) error {
	return query.Verify(ctx, sess, s.stmts)
}

func (s *store) find(ctx context.Context, tx *sqlate.Tx, sha256, profile string) (Record, error) {
	return s.findRows.One(ctx, tx, query.Args{"sha256": sha256, "profile": profile})
}

func (s *store) record(ctx context.Context, tx *sqlate.Tx, r Record) error {
	args := query.Args{"sha256": r.SHA256, "profile": r.Profile, "state": string(r.State), "job_id": nil, "error": nil}
	if r.JobID != nil {
		args["job_id"] = *r.JobID
	}
	if r.Error != nil {
		args["error"] = *r.Error
	}
	_, err := s.create.Exec(ctx, tx, args)
	return err
}
