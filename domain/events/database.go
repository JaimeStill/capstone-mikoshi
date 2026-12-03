package events

import (
	"context"
	"database/sql"
	"embed"
	"errors"

	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
)

//go:embed statements/*.sql
var files embed.FS

type store struct {
	db      *data.Database
	stmts   *query.Statements
	job     query.Rows[string]
	content query.Rows[string]
}

func newStore(db *data.Database) *store {
	stmts := db.Catalog.MustCompile(files, "statements", db.Dialect())
	s := &store{
		db:      db,
		stmts:   stmts,
		job:     stmts.Statement("find_job").Scan(query.Scalar[string]),
		content: stmts.Statement("find_content").Scan(query.Scalar[string]),
	}
	db.Register("events", stmts, s)
	return s
}

// Verify prepares every statement against the live schema over sess,
// making the store a query.Verifier.
func (s *store) Verify(ctx context.Context, sess sqlate.Session) error {
	return query.Verify(ctx, sess, s.stmts)
}

func (s *store) submission(ctx context.Context, job string) (string, bool, error) {
	return found(s.job.One(ctx, s.db, query.Args{"job_id": job}))
}

func (s *store) held(ctx context.Context, sha256 string) (bool, error) {
	_, ok, err := found(s.content.One(ctx, s.db, query.Args{"sha256": sha256}))
	return ok, err
}

func found(sha256 string, err error) (string, bool, error) {
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	return sha256, err == nil, err
}
