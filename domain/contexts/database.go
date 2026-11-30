package contexts

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"uuid"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/correlation"
	"github.com/JaimeStill/capstone-mikoshi/data"
)

//go:embed statements/*.sql
var files embed.FS

type store struct {
	db        *data.Database
	events    *Recorder
	stmts     *query.Statements
	findRows  query.Rows[Context]
	named     query.Rows[Context]
	ancestors query.Rows[Context]
	children  query.Projection[Context]
	create    query.Returning[Context]
	rename    query.Returning[Context]
	move      query.Returning[Context]
	subtree   query.Rows[Node]
	inSubtree query.Rows[int64]
	size      query.Rows[int64]
	delete    query.Statement
}

func newStore(db *data.Database, events *Recorder) *store {
	stmts := db.Catalog.MustCompile(files, "statements", db.Dialect())
	scan := query.Scanner[Context]()
	s := &store{
		db:        db,
		events:    events,
		stmts:     stmts,
		findRows:  stmts.Statement("find").Scan(scan),
		named:     stmts.Statement("child_named").Scan(scan),
		ancestors: stmts.Statement("path").Scan(scan),
		children:  stmts.Statement("children").Project(scan),
		create:    stmts.Statement("create").Returning(scan),
		rename:    stmts.Statement("rename").Returning(scan),
		move:      stmts.Statement("move").Returning(scan),
		subtree:   stmts.Statement("subtree").Scan(query.Scanner[Node]()),
		inSubtree: stmts.Statement("in_subtree").Scan(query.Scalar[int64]),
		size:      stmts.Statement("subtree_size").Scan(query.Scalar[int64]),
		delete:    stmts.Statement("delete"),
	}
	db.Register("contexts", stmts, s)
	return s
}

// Verify prepares every statement and the children projection's field
// contract against the live schema over sess, making the store a
// query.Verifier.
func (s *store) Verify(ctx context.Context, sess sqlate.Session) error {
	return query.Verify(ctx, sess, s.stmts, s.children)
}

func (s *store) find(ctx context.Context, sess sqlate.Session, id string) (Context, error) {
	return s.findRows.One(ctx, sess, query.Args{"id": id})
}

func (s *store) resolve(ctx context.Context, names []string) (Context, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (Context, error) {
		at, err := s.find(ctx, tx, Root)
		for _, name := range names {
			if err != nil {
				return Context{}, err
			}
			at, err = s.named.One(ctx, tx, query.Args{"parent_id": at.ID, "name": name})
		}
		return at, err
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
}

func (s *store) path(ctx context.Context, id string) ([]Context, error) {
	rows, err := s.ancestors.All(ctx, s.db, query.Args{"id": id})
	if err != nil {
		return nil, err
	}
	byID := make(map[string]Context, len(rows))
	for _, c := range rows {
		byID[c.ID] = c
	}
	var chain []Context
	for at, ok := byID[id]; ok && len(chain) < len(rows); {
		chain = append(chain, at)
		if at.ParentID == nil {
			break
		}
		at, ok = byID[*at.ParentID]
	}
	if len(chain) == 0 {
		return nil, sql.ErrNoRows
	}
	slices.Reverse(chain)
	return chain, nil
}

func (s *store) listChildren(ctx context.Context, parentID string, q web.Query) ([]Context, web.Paging, error) {
	if _, err := s.find(ctx, s.db, parentID); err != nil {
		return nil, web.Paging{}, err
	}
	d := query.Directives{Sort: []query.Sort{{Field: "name"}}}
	base := query.Args{"parent_id": parentID}
	var (
		c   query.Collection[Context]
		err error
	)
	if q.Cursor != "" {
		c, err = s.children.Continue(ctx, s.db, d, query.Cursor(q.Cursor), q.Size, base)
	} else {
		c, err = s.children.List(ctx, s.db, d, query.Page{Number: q.Page, Size: q.Size}, base)
	}
	if err != nil {
		return nil, web.Paging{}, err
	}
	p := web.Paging{More: c.More, Next: string(c.Next)}
	if c.Total != query.NoTotal {
		p.Total = new(c.Total)
	}
	return c.Items, p, nil
}

func (s *store) setName(ctx context.Context, id, name string) (Context, error) {
	return s.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (Context, error) {
		renamed, changed, err := s.rename.One(ctx, tx, query.Args{"id": id, "name": name})
		if errors.Is(err, sqlate.ErrUniqueViolation) {
			return Context{}, fmt.Errorf("%w: %q", ErrNameTaken, name)
		}
		if err != nil {
			return Context{}, err
		}
		if changed {
			raiseStored(ctx, q, ContextRenamed, renamed)
		}
		return renamed, nil
	}), nil)
}

func (s *store) insert(ctx context.Context, c CreateContext) (Context, error) {
	args := query.Args{
		"id":        uuid.NewV7().String(),
		"parent_id": c.ParentID,
		"name":      c.Name,
		"kind":      string(c.Kind),
		"filter":    nil,
	}
	if c.Filter != nil {
		raw, err := json.Marshal(c.Filter)
		if err != nil {
			return Context{}, err
		}
		args["filter"] = string(raw)
	}
	return s.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (Context, error) {
		if err := s.db.Lock(ctx, tx, data.LockContextTree); err != nil {
			return Context{}, err
		}
		parent, err := s.find(ctx, tx, c.ParentID)
		if errors.Is(err, sql.ErrNoRows) {
			return Context{}, fmt.Errorf("%w: %s", ErrParentNotFound, c.ParentID)
		}
		if err != nil {
			return Context{}, err
		}
		if parent.Kind == KindQuery {
			return Context{}, fmt.Errorf("%w: %s", ErrQueryParent, c.ParentID)
		}
		created, _, err := s.create.One(ctx, tx, args)
		if errors.Is(err, sqlate.ErrUniqueViolation) {
			return Context{}, fmt.Errorf("%w: %q under %s", ErrNameTaken, c.Name, c.ParentID)
		}
		if err != nil {
			return Context{}, err
		}
		raiseStored(ctx, q, ContextCreated, created)
		return created, nil
	}), nil)
}

func (s *store) resolveSubtree(ctx context.Context, id string) ([]Node, error) {
	nodes, err := s.subtree.All(ctx, s.db, query.Args{"id": id})
	if err != nil {
		return nil, err
	}
	if len(nodes) == 0 {
		return nil, sql.ErrNoRows
	}
	return nodes, nil
}

func (s *store) relocate(ctx context.Context, id string, m MoveContext) (Context, error) {
	return s.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (Context, error) {
		if err := s.db.Lock(ctx, tx, data.LockContextTree); err != nil {
			return Context{}, err
		}
		moved, err := s.find(ctx, tx, id)
		if err != nil {
			return Context{}, err
		}
		parent, err := s.find(ctx, tx, m.ParentID)
		if errors.Is(err, sql.ErrNoRows) {
			return Context{}, fmt.Errorf("%w: %s", ErrParentNotFound, m.ParentID)
		}
		if err != nil {
			return Context{}, err
		}
		if parent.Kind == KindQuery {
			return Context{}, fmt.Errorf("%w: %s", ErrQueryParent, m.ParentID)
		}
		n, err := s.inSubtree.One(ctx, tx, query.Args{"node": id, "candidate": m.ParentID})
		if err != nil {
			return Context{}, err
		}
		if n > 0 {
			return Context{}, fmt.Errorf("%w: %s is in the subtree of %s", ErrCycle, m.ParentID, id)
		}
		name := moved.Name
		if m.Name != nil {
			name = *m.Name
		}
		updated, changed, err := s.move.One(ctx, tx, query.Args{"id": id, "parent_id": m.ParentID, "name": name})
		if errors.Is(err, sqlate.ErrUniqueViolation) {
			return Context{}, fmt.Errorf("%w: %q under %s", ErrNameTaken, name, m.ParentID)
		}
		if err != nil {
			return Context{}, err
		}
		if changed {
			raiseStored(ctx, q, ContextMoved, updated)
		}
		return updated, nil
	}), nil)
}

func (s *store) remove(ctx context.Context, id string, confirm int64) error {
	_, err := s.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (struct{}, error) {
		if err := s.db.Lock(ctx, tx, data.LockContextTree); err != nil {
			return struct{}{}, err
		}
		n, err := s.size.One(ctx, tx, query.Args{"id": id})
		if err != nil {
			return struct{}{}, err
		}
		if n == 0 {
			return struct{}{}, sql.ErrNoRows
		}
		if descendants := n - 1; descendants != confirm {
			return struct{}{}, &DescendantsError{Count: descendants}
		}
		if _, err := s.delete.Exec(ctx, tx, query.Args{"id": id}); err != nil {
			return struct{}{}, err
		}
		ContextDeleted.Raise(q, id, ContextDeletedData{ID: id}, correlation.RaiseOptions(ctx))
		return struct{}{}, nil
	}), nil)
	return err
}
