package items

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"
	"uuid"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-storage"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/correlation"
	"github.com/JaimeStill/capstone-mikoshi/data"
)

//go:embed statements/*.sql
var files embed.FS

type store struct {
	db            *data.Database
	objects       *storage.Store
	events        *Recorder
	profile       string
	stmts         *query.Statements
	findRows      query.Rows[Item]
	originRows    query.Rows[originRow]
	uploadRows    query.Rows[Item]
	fileRows      query.Rows[Item]
	referenceRows query.Rows[string]
	list          query.Projection[Item]
	covered       query.Projection[Item]
	content       query.Projection[Item]
	create        query.Returning[Item]
	touchBlob     query.Returning[blobRow]
	createBlob    query.Statement
	createOrigin  query.Statement
	markBlob      query.Statement
	placeRef      query.Statement
	withdrawRef   query.Statement
	claimStale    query.Rows[string]
	reclaimBlob   query.Statement
	touchItemBlob query.Statement
	deleteRefs    query.Statement
	deleteItem    query.Statement
	claimOrphan   query.Rows[string]
	sourceTexts   query.Rows[string]
	deleteOccurs  query.Statement
	orphanChunks  query.Rows[string]
	deleteChunks  query.Statement
	deleteEmbeds  query.Statement
	dropOrphan    query.Statement
	ingestRows    query.Rows[ingestRow]
	deleteIngests query.Statement
	fillDurations query.Statement
}

func newStore(db *data.Database, objects *storage.Store, events *Recorder, profile string) *store {
	stmts := db.Catalog.MustCompile(files, "statements", db.Dialect())
	scan := query.Scanner[Item]()
	s := &store{
		db:            db,
		objects:       objects,
		events:        events,
		profile:       profile,
		stmts:         stmts,
		findRows:      stmts.Statement("find").Scan(scan),
		originRows:    stmts.Statement("analysis").Scan(query.Scanner[originRow]()),
		uploadRows:    stmts.Statement("find_upload").Scan(scan),
		fileRows:      stmts.Statement("find_file").Scan(scan),
		referenceRows: stmts.Statement("find_reference").Scan(query.Scalar[string]),
		list:          stmts.Statement("list").Project(scan),
		covered:       stmts.Statement("covered").Project(scan),
		content:       stmts.Statement("content").Project(scan),
		create:        stmts.Statement("create").Returning(scan),
		touchBlob:     stmts.Statement("touch_blob").Returning(query.Scanner[blobRow]()),
		createBlob:    stmts.Statement("create_blob"),
		createOrigin:  stmts.Statement("create_analysis"),
		markBlob:      stmts.Statement("mark_blob"),
		placeRef:      stmts.Statement("place"),
		withdrawRef:   stmts.Statement("withdraw"),
		claimStale:    stmts.Statement("claim_stale_blob").Scan(query.Scalar[string]),
		reclaimBlob:   stmts.Statement("reclaim_blob"),
		touchItemBlob: stmts.Statement("touch_item_blob"),
		deleteRefs:    stmts.Statement("delete_references"),
		deleteItem:    stmts.Statement("delete"),
		claimOrphan:   stmts.Statement("claim_orphan_blob").Scan(query.Scalar[string]),
		sourceTexts:   stmts.Statement("source_texts").Scan(query.Scalar[string]),
		deleteOccurs:  stmts.Statement("delete_occurrences"),
		orphanChunks:  stmts.Statement("orphan_chunk_texts").Scan(query.Scalar[string]),
		deleteChunks:  stmts.Statement("delete_orphan_chunks"),
		deleteEmbeds:  stmts.Statement("delete_orphan_embeddings"),
		dropOrphan:    stmts.Statement("reclaim_orphan_blob"),
		ingestRows:    stmts.Statement("ingest_states").Scan(query.Scanner[ingestRow]()),
		deleteIngests: stmts.Statement("delete_ingests"),
		fillDurations: stmts.Statement("fill_duration"),
	}
	db.Register("items", stmts, s)
	return s
}

// Verify prepares every statement and the list, covered, and content
// projections' field contracts against the live schema over sess, making
// the store a query.Verifier.
func (s *store) Verify(ctx context.Context, sess sqlate.Session) error {
	return query.Verify(ctx, sess, s.stmts, s.list, s.covered, s.content)
}

func filterFields(db *data.Database) []query.Field {
	list := db.Catalog.MustCompile(files, "statements", db.Dialect()).Statement("list")
	return slices.DeleteFunc(list.Fields(), func(f query.Field) bool {
		return slices.Contains(list.Keys(), f.Name)
	})
}

func (s *store) find(ctx context.Context, id string) (Item, error) {
	item, err := s.findRows.One(ctx, s.db, query.Args{"id": id})
	if err != nil || item.Type != TypeAnalysis {
		return item, err
	}
	row, err := s.originRows.One(ctx, s.db, query.Args{"item_id": id})
	if err != nil {
		return Item{}, err
	}
	origin, err := row.origin()
	if err != nil {
		return Item{}, fmt.Errorf("items: the origin of analysis %s: %w", id, err)
	}
	item.Origin = &origin
	return item, nil
}

type originRow struct {
	ContextID         string     `json:"context_id"`
	SessionID         string     `json:"session_id"`
	TargetContextID   *string    `json:"target_context_id"`
	TurnSeq           *int       `json:"turn_seq"`
	Model             string     `json:"model"`
	SystemPrompt      *string    `json:"system_prompt"`
	Messages          []byte     `json:"messages"`
	Instruction       *string    `json:"instruction"`
	OutputSchema      []byte     `json:"output_schema"`
	Citations         []byte     `json:"citations"`
	DecisionID        *string    `json:"decision_id"`
	DecidedAt         *time.Time `json:"decided_at"`
	RequestID         *string    `json:"request_id"`
	SubagentSessionID *string    `json:"subagent_session_id"`
	Continues         *string    `json:"continues"`
}

func (r originRow) origin() (Origin, error) {
	o := Origin{
		ContextID: r.ContextID, SessionID: r.SessionID, TurnSeq: r.TurnSeq, Model: r.Model,
		SystemPrompt: r.SystemPrompt, Instruction: r.Instruction,
	}
	if r.TargetContextID != nil {
		o.TargetContextID = *r.TargetContextID
	}
	if r.SubagentSessionID != nil {
		o.SubagentSessionID = *r.SubagentSessionID
	}
	if r.Continues != nil {
		o.Continues = *r.Continues
	}
	if r.DecisionID != nil && r.DecidedAt != nil {
		o.Approval = &Approval{DecisionID: *r.DecisionID, DecidedAt: *r.DecidedAt}
		if r.RequestID != nil {
			o.Approval.RequestID = *r.RequestID
		}
	}
	if r.Messages != nil {
		if err := json.Unmarshal(r.Messages, &o.Messages); err != nil {
			return Origin{}, fmt.Errorf("messages: %w", err)
		}
	}
	if r.OutputSchema != nil {
		o.Schema = json.RawMessage(r.OutputSchema)
	}
	if err := json.Unmarshal(r.Citations, &o.Citations); err != nil {
		return Origin{}, fmt.Errorf("citations: %w", err)
	}
	return o, nil
}

func originArgs(itemID string, o Origin) (query.Args, error) {
	citations, err := json.Marshal(o.Citations)
	if err != nil {
		return nil, err
	}
	args := query.Args{
		"item_id":             itemID,
		"context_id":          o.ContextID,
		"session_id":          o.SessionID,
		"turn_seq":            nil,
		"model":               o.Model,
		"system_prompt":       nil,
		"messages":            nil,
		"instruction":         nil,
		"output_schema":       nil,
		"citations":           string(citations),
		"target_context_id":   nil,
		"decision_id":         nil,
		"decided_at":          nil,
		"request_id":          nil,
		"subagent_session_id": nil,
		"continues":           nil,
	}
	if o.SubagentSessionID != "" {
		args["subagent_session_id"] = o.SubagentSessionID
	}
	if o.Continues != "" {
		args["continues"] = o.Continues
	}
	if o.TargetContextID != "" {
		args["target_context_id"] = o.TargetContextID
	}
	if a := o.Approval; a != nil {
		args["decision_id"], args["decided_at"] = a.DecisionID, a.DecidedAt
		if a.RequestID != "" {
			args["request_id"] = a.RequestID
		}
	}
	if o.TurnSeq != nil {
		args["turn_seq"] = *o.TurnSeq
	}
	if o.SystemPrompt != nil {
		args["system_prompt"] = *o.SystemPrompt
	}
	if o.Messages != nil {
		messages, err := json.Marshal(o.Messages)
		if err != nil {
			return nil, err
		}
		args["messages"] = string(messages)
	}
	if o.Instruction != nil {
		args["instruction"] = *o.Instruction
	}
	if o.Schema != nil {
		args["output_schema"] = string(o.Schema)
	}
	return args, nil
}

const ingestPending = "pending"

type ingestRow struct {
	SHA256 string `json:"sha256"`
	State  string `json:"state"`
}

func (s *store) ingested(ctx context.Context, list []Item) error {
	for i := range list {
		list[i].Ingest = ingestPending
	}
	if s.profile == "" || len(list) == 0 {
		return nil
	}
	digests := make([]string, len(list))
	for i, item := range list {
		digests[i] = item.SHA256
	}
	rows, err := s.ingestRows.All(ctx, s.db, query.Args{"profile": s.profile, "digests": digests})
	if err != nil {
		return err
	}
	states := make(map[string]string, len(rows))
	for _, r := range rows {
		states[r.SHA256] = r.State
	}
	for i := range list {
		if state, ok := states[list[i].SHA256]; ok {
			list[i].Ingest = state
		}
	}
	return nil
}

func (s *store) fillDuration(ctx context.Context, tx *sqlate.Tx, sha256 string, seconds float64) error {
	_, err := s.fillDurations.Exec(ctx, tx, query.Args{"sha256": sha256, "duration": seconds})
	return err
}

func (s *store) byUpload(ctx context.Context, uploadID string) (Item, error) {
	return s.uploadRows.One(ctx, s.db, query.Args{"upload_id": uploadID})
}

func (s *store) byFile(ctx context.Context, sess sqlate.Session, n newItem) (Item, error) {
	return s.fileRows.One(ctx, sess, query.Args{"sha256": n.SHA256, "name": n.Name, "upload_id": n.UploadID})
}

func (s *store) placed(ctx context.Context, contextID, itemID string) (bool, error) {
	_, err := s.referenceRows.One(ctx, s.db, query.Args{"context_id": contextID, "item_id": itemID})
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

func (s *store) page(ctx context.Context, q web.Query) ([]Item, web.Paging, error) {
	return read(ctx, s.db, s.list, q)
}

func (s *store) pageContent(ctx context.Context, sha256 string, q web.Query) ([]Item, web.Paging, error) {
	return read(ctx, s.db, s.content, q, query.Args{"sha256": sha256})
}

const collectPageSize = 500

func (s *store) matching(ctx context.Context, filters []query.Filter) ([]string, error) {
	list, err := collect(ctx, s.db, s.list, filters)
	if err != nil {
		return nil, err
	}
	ids := make([]string, len(list))
	for i, item := range list {
		ids[i] = item.ID
	}
	return ids, nil
}

func (s *store) scoped(ctx context.Context, contexts, matches []string, filters []query.Filter) ([]Item, error) {
	return collect(ctx, s.db, s.covered, filters, query.Args{"contexts": contexts, "matches": matches})
}

func collect(ctx context.Context, db *data.Database, view query.Projection[Item], filters []query.Filter, base ...query.Args) ([]Item, error) {
	d := query.Directives{Filters: filters, Total: query.TotalNone}
	var out []Item
	c, err := view.List(ctx, db, d, query.Page{Number: 1, Size: collectPageSize}, base...)
	for {
		if err != nil {
			return nil, err
		}
		out = append(out, c.Items...)
		if c.Next == "" {
			return out, nil
		}
		c, err = view.Continue(ctx, db, d, c.Next, collectPageSize, base...)
	}
}

func (s *store) pageCovered(ctx context.Context, contexts, matches []string, q web.Query) ([]Item, web.Paging, error) {
	return read(ctx, s.db, s.covered, q, query.Args{"contexts": contexts, "matches": matches})
}

func read(ctx context.Context, db *data.Database, view query.Projection[Item], q web.Query, base ...query.Args) ([]Item, web.Paging, error) {
	var (
		c   query.Collection[Item]
		err error
	)
	if q.Cursor != "" {
		c, err = view.Continue(ctx, db, query.Directives{}, query.Cursor(q.Cursor), q.Size, base...)
	} else {
		c, err = view.List(ctx, db, query.Directives{}, query.Page{Number: q.Page, Size: q.Size}, base...)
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

type newItem struct {
	CreateFile
	itemType Type
	route    string
	kind     *string
	origin   *Origin
	place    bool
}

func (s *store) insert(ctx context.Context, tx *sqlate.Tx, q *event.Queue, n newItem) (Item, bool, error) {
	if n.itemType == TypeFile {
		existing, err := s.byFile(ctx, tx, n)
		if err == nil {
			return existing, true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return Item{}, false, err
		}
	}
	args := query.Args{
		"id":         uuid.NewV7().String(),
		"type":       string(n.itemType),
		"name":       n.Name,
		"media_type": n.MediaType,
		"sha256":     n.SHA256,
		"size":       n.Size,
		"route":      n.route,
		"kind":       nil,
		"upload_id":  nil,
		"profile":    s.profile,
	}
	if n.kind != nil {
		args["kind"] = *n.kind
	}
	if n.UploadID != "" {
		args["upload_id"] = n.UploadID
	}
	created, _, err := s.create.One(ctx, tx, args)
	if err != nil {
		return Item{}, false, err
	}
	created.Contexts = Placements{}
	if n.origin == nil {
		raiseCreated(ctx, q, created)
		return created, false, nil
	}
	origin, err := originArgs(created.ID, *n.origin)
	if err != nil {
		return Item{}, false, err
	}
	if _, err := s.createOrigin.Exec(ctx, tx, origin); err != nil {
		return Item{}, false, err
	}
	created.Origin = n.origin
	raiseCreated(ctx, q, created)
	if !n.place {
		return created, false, nil
	}
	home := n.origin.home()
	if _, err := s.placeRef.Exec(ctx, tx, query.Args{"context_id": home, "item_id": created.ID}); err != nil {
		return Item{}, false, err
	}
	raiseReference(ctx, q, ContextItemAdded, home, created.ID)
	created.Contexts = Placements{home}
	return created, false, nil
}

const (
	constraintReferenceItem    = "fk_context_item_item"
	constraintReferenceContext = "fk_context_item_context"
)

func (s *store) place(ctx context.Context, contextID, itemID string) error {
	_, err := s.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (struct{}, error) {
		if _, err := s.placeRef.Exec(ctx, tx, query.Args{"context_id": contextID, "item_id": itemID}); err != nil {
			return struct{}{}, err
		}
		raiseReference(ctx, q, ContextItemAdded, contextID, itemID)
		return struct{}{}, nil
	}), nil)
	if errors.Is(err, sqlate.ErrUniqueViolation) {
		return nil
	}
	if ce, ok := errors.AsType[*sqlate.ConstraintError](err); ok && errors.Is(err, sqlate.ErrForeignKeyViolation) {
		if ce.Constraint == constraintReferenceItem {
			return fmt.Errorf("%w: %s", ErrItemNotFound, itemID)
		}
		return fmt.Errorf("%w: %s", ErrContextNotFound, contextID)
	}
	return err
}

func (s *store) delete(ctx context.Context, id string) error {
	_, err := s.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (struct{}, error) {
		args := query.Args{"id": id}
		if _, err := s.touchItemBlob.Exec(ctx, tx, args); err != nil {
			return struct{}{}, err
		}
		if _, err := s.deleteRefs.Exec(ctx, tx, args); err != nil {
			return struct{}{}, err
		}
		n, err := s.deleteItem.Exec(ctx, tx, args)
		if err != nil {
			return struct{}{}, err
		}
		if n == 0 {
			return struct{}{}, sql.ErrNoRows
		}
		ItemDeleted.Raise(q, id, ItemDeletedData{ID: id}, correlation.RaiseOptions(ctx))
		return struct{}{}, nil
	}), nil)
	return err
}

func (s *store) withdraw(ctx context.Context, contextID, itemID string) error {
	_, err := s.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (struct{}, error) {
		n, err := s.withdrawRef.Exec(ctx, tx, query.Args{"context_id": contextID, "item_id": itemID})
		if err != nil {
			return struct{}{}, err
		}
		if n > 0 {
			raiseReference(ctx, q, ContextItemRemoved, contextID, itemID)
			return struct{}{}, nil
		}
		_, err = s.findRows.One(ctx, tx, query.Args{"id": itemID})
		if errors.Is(err, sql.ErrNoRows) {
			return struct{}{}, fmt.Errorf("%w: %s", ErrItemNotFound, itemID)
		}
		return struct{}{}, err
	}), nil)
	return err
}
