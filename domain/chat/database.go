package chat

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

	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

//go:embed statements/*.sql
var files embed.FS

type store struct {
	db           *data.Database
	stmts        *query.Statements
	findRows     query.Rows[Session]
	byID         query.Rows[Session]
	sessions     query.Projection[Session]
	allSessions  query.Projection[ListedSession]
	filtered     query.Projection[ListedSession]
	saidTurns    query.Projection[SaidTurn]
	saidMessages query.Rows[saidMessages]
	saidSettings query.Statement
	pathsOf      query.Rows[pathStep]
	create       query.Returning[Session]
	rename       query.Returning[Session]
	remove       query.Statement
	markSaved    query.Statement
	touch        query.Returning[Session]
	appendTurn   query.Statement
	turnRows     query.Rows[Turn]
	answerRows   query.Rows[storedTurn]
	chunks       query.Rows[chunkRow]
	takeLease    query.Statement
	renewLease   query.Statement
	freeLease    query.Statement
	lockSession  query.Statement
	queue        query.Returning[QueuedMessage]
	queuedRows   query.Rows[queuedRow]
	waitingRows  query.Rows[QueuedMessage]
	markTaken    query.Statement
	dequeue      query.Statement
	addRule      query.Returning[storedRule]
	ruleRows     query.Rows[storedRule]
	removeRule   query.Statement
	pathRows     query.Rows[pathRule]
	takeDecide   query.Statement
	addPending   query.Statement
	pendingRows  query.Rows[pendingCall]
	decideCall   query.Statement
	createChild  query.Returning[Session]
	endRun       query.Statement
	childRows    query.Rows[Child]
	findChild    query.Rows[Child]
	callTurn     query.Rows[callTurn]
	subagent     query.Rows[subagentRow]
	childRun     query.Rows[childRun]
	resumeRun    query.Statement
	pauseRun     query.Statement
	continueRun  query.Statement
	deferRun     query.Statement
	decidedRows  query.Rows[decidedRow]
	heldRows     query.Rows[heldRow]
	cutRun       query.Statement
	addResult    query.Statement
	deliverRuns  query.Statement
	sessionIDs   query.Rows[sessionID]
}

type queuedRow struct {
	QueuedMessage
	Child  *string      `json:"child_session_id"`
	Status *ChildStatus `json:"status"`
}

func (m queuedRow) held() bool {
	return m.Child != nil && m.Status != nil && (*m.Status == ChildRunning || *m.Status == ChildPaused)
}

func (m queuedRow) to(child string) bool {
	return m.Child != nil && *m.Child == child
}

type pathStep struct {
	Of string `json:"of"`
	ContextStep
}

type sessionID struct {
	ID string `json:"id"`
}

type subagentRow struct {
	Status ChildStatus `json:"status"`
}

type childRun struct {
	ID          string      `json:"-"`
	Status      ChildStatus `json:"status"`
	CallID      string      `json:"call_id"`
	Target      string      `json:"target"`
	Name        *string     `json:"name"`
	Instruction *string     `json:"instruction"`
	ItemID      *string     `json:"item_id"`
	DecisionID  *string     `json:"decision_id"`
	DecidedAt   *time.Time  `json:"decided_at"`
	RequestID   *string     `json:"request_id"`
}

type heldRow struct {
	ID         string      `json:"id"`
	Target     string      `json:"target"`
	Name       *string     `json:"name"`
	Status     ChildStatus `json:"status"`
	DecisionID *string     `json:"decision_id"`
	ResultID   *string     `json:"result_id"`
	Result     *string     `json:"result"`
}

type decidedRow struct {
	CallID   string  `json:"call_id"`
	Decision string  `json:"decision"`
	Note     *string `json:"note"`
}

func (r childRun) approval() *items.Approval {
	if r.DecisionID == nil || r.DecidedAt == nil {
		return nil
	}
	a := &items.Approval{DecisionID: *r.DecisionID, DecidedAt: *r.DecidedAt}
	if r.RequestID != nil {
		a.RequestID = *r.RequestID
	}
	return a
}

type pendingCall struct {
	Interaction
	SessionID    string  `json:"session_id"`
	ContextID    string  `json:"context_id"`
	ParentCallID *string `json:"parent_call_id"`
	call         string
}

type callTurn struct {
	Seq int `json:"seq"`
}

type storedRule struct {
	ID        string    `json:"id"`
	ContextID string    `json:"context_id"`
	Tool      string    `json:"tool"`
	Argument  *string   `json:"argument"`
	Values    texts     `json:"argument_values"`
	Effect    string    `json:"effect"`
	CreatedAt time.Time `json:"created_at"`
}

func (r storedRule) rule() Rule {
	out := Rule{ID: r.ID, ContextID: r.ContextID, Tool: r.Tool, Values: r.Values, Effect: agent.Effect(r.Effect), CreatedAt: r.CreatedAt}
	if r.Argument != nil {
		out.Argument = *r.Argument
	}
	return out
}

type pathRule struct {
	ContextID string     `json:"context_id"`
	Depth     int        `json:"depth"`
	ID        *string    `json:"id"`
	Tool      *string    `json:"tool"`
	Argument  *string    `json:"argument"`
	Values    texts      `json:"argument_values"`
	Effect    *string    `json:"effect"`
	CreatedAt *time.Time `json:"created_at"`
}

type texts []string

func (v *texts) Scan(src any) error {
	switch b := src.(type) {
	case nil:
		*v = nil
		return nil
	case []byte:
		return json.Unmarshal(b, (*[]string)(v))
	case string:
		return json.Unmarshal([]byte(b), (*[]string)(v))
	}
	return fmt.Errorf("chat: cannot scan %T into texts", src)
}

type storedTurn struct {
	Seq   int     `json:"seq"`
	Items Items   `json:"items"`
	Model *string `json:"model"`
}

type saidMessages struct {
	SessionID string `json:"session_id"`
	Seq       int    `json:"seq"`
	Items     Items  `json:"items"`
	Children  texts  `json:"children"`
}

type chunkRow struct {
	Kind             string `json:"kind"`
	SourceTextSHA256 string `json:"source_text_sha256"`
	Chunker          int    `json:"chunker"`
	ChunkIndex       int    `json:"chunk_index"`
	SpanStart        int    `json:"span_start"`
	SpanEnd          int    `json:"span_end"`
	Text             string `json:"text"`
}

func newStore(db *data.Database) *store {
	stmts := db.Catalog.MustCompile(files, "statements", db.Dialect())
	scan := query.Scanner[Session]()
	s := &store{
		db:           db,
		stmts:        stmts,
		findRows:     stmts.Statement("find").Scan(scan),
		byID:         stmts.Statement("find_by_id").Scan(scan),
		sessions:     stmts.Statement("sessions").Project(scan),
		allSessions:  stmts.Statement("all_sessions").Project(query.Scanner[ListedSession]()),
		filtered:     stmts.Statement("filtered_sessions").Project(query.Scanner[ListedSession]()),
		saidTurns:    stmts.Statement("said_turns").Project(query.Scanner[SaidTurn]()),
		saidMessages: stmts.Statement("said_messages").Scan(query.Scanner[saidMessages]()),
		saidSettings: stmts.Statement("said_settings"),
		pathsOf:      stmts.Statement("context_paths").Scan(query.Scanner[pathStep]()),
		create:       stmts.Statement("create").Returning(scan),
		markSaved:    stmts.Statement("mark_saved"),
		remove:       stmts.Statement("delete_session"),
		rename:       stmts.Statement("rename_session").Returning(scan),
		touch:        stmts.Statement("touch_session").Returning(scan),
		appendTurn:   stmts.Statement("append_turn"),
		turnRows:     stmts.Statement("turns").Scan(query.Scanner[Turn]()),
		answerRows:   stmts.Statement("answer_turns").Scan(query.Scanner[storedTurn]()),
		chunks:       stmts.Statement("item_chunks").Scan(query.Scanner[chunkRow]()),
		takeLease:    stmts.Statement("take_lease"),
		renewLease:   stmts.Statement("renew_lease"),
		freeLease:    stmts.Statement("release_lease"),
		lockSession:  stmts.Statement("lock_session"),
		queue:        stmts.Statement("queue_message").Returning(query.Scanner[QueuedMessage]()),
		queuedRows:   stmts.Statement("queued_messages").Scan(query.Scanner[queuedRow]()),
		waitingRows:  stmts.Statement("waiting_messages").Scan(query.Scanner[QueuedMessage]()),
		markTaken:    stmts.Statement("mark_taken"),
		dequeue:      stmts.Statement("dequeue"),
		addRule:      stmts.Statement("add_rule").Returning(query.Scanner[storedRule]()),
		ruleRows:     stmts.Statement("rule").Scan(query.Scanner[storedRule]()),
		removeRule:   stmts.Statement("remove_rule"),
		pathRows:     stmts.Statement("path_rules").Scan(query.Scanner[pathRule]()),
		takeDecide:   stmts.Statement("take_lease_to_decide"),
		addPending:   stmts.Statement("add_interaction"),
		pendingRows:  stmts.Statement("pending_interactions").Scan(query.Scanner[pendingCall]()),
		decideCall:   stmts.Statement("decide_interaction"),
		createChild:  stmts.Statement("create_child").Returning(scan),
		endRun:       stmts.Statement("end_child"),
		childRows:    stmts.Statement("children").Scan(query.Scanner[Child]()),
		findChild:    stmts.Statement("find_child").Scan(query.Scanner[Child]()),
		callTurn:     stmts.Statement("call_turn").Scan(query.Scanner[callTurn]()),
		subagent:     stmts.Statement("subagent").Scan(query.Scanner[subagentRow]()),
		childRun:     stmts.Statement("child").Scan(query.Scanner[childRun]()),
		resumeRun:    stmts.Statement("resume_child"),
		pauseRun:     stmts.Statement("pause_child"),
		continueRun:  stmts.Statement("continue_child"),
		deferRun:     stmts.Statement("defer_child"),
		decidedRows:  stmts.Statement("decided_calls").Scan(query.Scanner[decidedRow]()),
		heldRows:     stmts.Statement("held_results").Scan(query.Scanner[heldRow]()),
		cutRun:       stmts.Statement("cut_child"),
		addResult:    stmts.Statement("add_result"),
		deliverRuns:  stmts.Statement("deliver_results"),
		sessionIDs:   stmts.Statement("context_sessions").Scan(query.Scanner[sessionID]()),
	}
	db.Register("chat", stmts, s)
	return s
}

// Verify prepares every statement and the sessions projections' field
// contracts against the live schema over sess, making the store a
// query.Verifier.
func (s *store) Verify(ctx context.Context, sess sqlate.Session) error {
	return query.Verify(ctx, sess, s.stmts, s.sessions, s.allSessions, s.filtered, s.saidTurns)
}

func (s *store) insertIn(ctx context.Context, tx *sqlate.Tx, contextID string) (Session, error) {
	args := query.Args{"id": uuid.NewV7().String(), "context_id": contextID}
	created, _, err := s.create.One(ctx, tx, args)
	if errors.Is(err, sqlate.ErrForeignKeyViolation) {
		return Session{}, fmt.Errorf("%w: %s", ErrContextNotFound, contextID)
	}
	return created, err
}

func (s *store) page(ctx context.Context, contextID string, q web.Query) ([]Session, web.Paging, error) {
	d := query.Directives{Sort: []query.Sort{{Field: "id", Descending: true}}}
	return pageOf(ctx, s.db, s.sessions, d, q, query.Args{"context_id": contextID})
}

func (s *store) pageAll(ctx context.Context, q web.Query, f sessionFilter) ([]ListedSession, web.Paging, error) {
	d := query.Directives{Sort: []query.Sort{{Field: "active_at", Descending: true}, {Field: "id", Descending: true}}}
	var paging web.Paging
	page, err := s.db.Transact(ctx, func(tx *sqlate.Tx) ([]ListedSession, error) {
		in, err := s.contextIn(ctx, tx, f)
		if err != nil {
			return nil, err
		}
		from, args := s.allSessions, []query.Args(nil)
		if in != nil || len(f.words) > 0 {
			from, args = s.filtered, []query.Args{{"context_id": in, "patterns": f.patterns()}}
		}
		page, p, err := pageOf(ctx, tx, from, d, q, args...)
		paging = p
		if err != nil || len(page) == 0 {
			return page, err
		}
		paths, err := pathsOver(ctx, s, tx, page, func(l ListedSession) string { return l.ContextID })
		if err != nil {
			return nil, err
		}
		for i, l := range page {
			page[i].Path = paths[l.ContextID]
		}
		return page, nil
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	return page, paging, err
}

func (s *store) contextIn(ctx context.Context, tx *sqlate.Tx, f sessionFilter) (any, error) {
	if f.contextID == "" {
		return nil, nil
	}
	path, err := s.pathsOf.All(ctx, tx, query.Args{"context_ids": []string{f.contextID}})
	if err != nil {
		return nil, err
	}
	if len(path) == 0 {
		return nil, fmt.Errorf("%w: %s", ErrContextNotFound, f.contextID)
	}
	return f.contextID, nil
}

func pathsOver[T any](ctx context.Context, s *store, tx *sqlate.Tx, page []T, contextOf func(T) string) (map[string][]ContextStep, error) {
	var ids []string
	for _, one := range page {
		if id := contextOf(one); !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	steps, err := s.pathsOf.All(ctx, tx, query.Args{"context_ids": ids})
	paths := make(map[string][]ContextStep, len(ids))
	for _, st := range steps {
		paths[st.Of] = append(paths[st.Of], st.ContextStep)
	}
	return paths, err
}

func pageOf[T any](ctx context.Context, sess sqlate.Session, from query.Projection[T], d query.Directives, q web.Query, base ...query.Args) ([]T, web.Paging, error) {
	var (
		c   query.Collection[T]
		err error
	)
	if q.Cursor != "" {
		c, err = from.Continue(ctx, sess, d, query.Cursor(q.Cursor), q.Size, base...)
	} else {
		c, err = from.List(ctx, sess, d, query.Page{Number: q.Page, Size: q.Size}, base...)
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

func (s *store) transcript(ctx context.Context, contextID, id string) (Transcript, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (Transcript, error) {
		session, err := s.findRows.One(ctx, tx, query.Args{"id": id, "context_id": contextID})
		if errors.Is(err, sql.ErrNoRows) {
			return Transcript{}, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
		}
		if err != nil {
			return Transcript{}, err
		}
		turns, err := s.turnRows.All(ctx, tx, query.Args{"session_id": id})
		if err != nil {
			return Transcript{}, err
		}
		if turns == nil {
			turns = []Turn{}
		}
		queued, err := s.waitingRows.All(ctx, tx, query.Args{"session_id": id})
		if err != nil {
			return Transcript{}, err
		}
		if queued == nil {
			queued = []QueuedMessage{}
		}
		pending, err := s.pendingIn(ctx, tx, id)
		if err != nil {
			return Transcript{}, err
		}
		children, err := s.childRows.All(ctx, tx, query.Args{"parent_session_id": id})
		if err != nil {
			return Transcript{}, err
		}
		if children == nil {
			children = []Child{}
		}
		return Transcript{Session: session, Turns: turns, Queued: queued, Pending: calls(pending), Children: children}, nil
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
}

func (s *store) childTranscript(ctx context.Context, contextID, parent, id string) (ChildTranscript, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (ChildTranscript, error) {
		_, err := s.findRows.One(ctx, tx, query.Args{"id": parent, "context_id": contextID})
		if errors.Is(err, sql.ErrNoRows) {
			return ChildTranscript{}, fmt.Errorf("%w: %s", ErrSessionNotFound, parent)
		}
		if err != nil {
			return ChildTranscript{}, err
		}
		child, err := s.findChild.One(ctx, tx, query.Args{"id": id, "parent_session_id": parent})
		if errors.Is(err, sql.ErrNoRows) {
			return ChildTranscript{}, fmt.Errorf("%w: %s", ErrSubagentNotFound, id)
		}
		if err != nil {
			return ChildTranscript{}, err
		}
		turns, err := s.turnRows.All(ctx, tx, query.Args{"session_id": id})
		if err != nil {
			return ChildTranscript{}, err
		}
		if turns == nil {
			turns = []Turn{}
		}
		return ChildTranscript{Child: child, Turns: turns}, nil
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
}

func (s *store) setNameIn(ctx context.Context, tx *sqlate.Tx, contextID, id, name string) (Session, bool, error) {
	renamed, changed, err := s.rename.One(ctx, tx, query.Args{"id": id, "context_id": contextID, "name": name})
	if errors.Is(err, sql.ErrNoRows) {
		return Session{}, false, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
	}
	return renamed, changed, err
}

func (s *store) deleteIn(ctx context.Context, tx *sqlate.Tx, contextID, id string) error {
	args := query.Args{"id": id, "context_id": contextID}
	n, err := s.remove.Exec(ctx, tx, args)
	if err != nil || n > 0 {
		return err
	}
	_, err = s.findRows.One(ctx, tx, args)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: %s", ErrSessionNotFound, id)
	}
	if err != nil {
		return err
	}
	return fmt.Errorf("%w: %s", ErrSessionBusy, id)
}

func (s *store) setSaved(ctx context.Context, contextID, id string, saved bool) error {
	n, err := s.markSaved.Exec(ctx, s.db, query.Args{"id": id, "context_id": contextID, "saved": saved})
	if err != nil {
		return err
	}
	if n == 0 {
		return fmt.Errorf("%w: %s", ErrSessionNotFound, id)
	}
	return nil
}

func (s *store) items(ctx context.Context, id string) (Items, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (Items, error) {
		if _, err := s.byID.One(ctx, tx, query.Args{"id": id}); errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
		} else if err != nil {
			return nil, err
		}
		return s.itemsIn(ctx, tx, id)
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
}

func (s *store) itemsIn(ctx context.Context, tx *sqlate.Tx, id string) (Items, error) {
	turns, err := s.turnRows.All(ctx, tx, query.Args{"session_id": id})
	if err != nil {
		return nil, err
	}
	var out Items
	for _, t := range turns {
		out = append(out, t.Items...)
	}
	return out, nil
}

func (s *store) answerTurns(ctx context.Context, contextID, id string, seq int) ([]storedTurn, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) ([]storedTurn, error) {
		if _, err := s.findRows.One(ctx, tx, query.Args{"id": id, "context_id": contextID}); errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
		} else if err != nil {
			return nil, err
		}
		turns, err := s.answerRows.All(ctx, tx, query.Args{"session_id": id, "seq": seq})
		if err != nil {
			return nil, err
		}
		if len(turns) == 0 || turns[len(turns)-1].Seq != seq {
			return nil, fmt.Errorf("%w: %d", ErrTurnNotFound, seq)
		}
		return turns, nil
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
}

func (s *store) callTurns(ctx context.Context, contextID, id, callID string) (int, []storedTurn, error) {
	var seq int
	turns, err := s.db.Transact(ctx, func(tx *sqlate.Tx) ([]storedTurn, error) {
		if _, err := s.findRows.One(ctx, tx, query.Args{"id": id, "context_id": contextID}); errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
		} else if err != nil {
			return nil, err
		}
		turn, err := s.callTurn.One(ctx, tx, query.Args{"session_id": id, "call_id": callID})
		if err != nil {
			return nil, err
		}
		seq = turn.Seq
		return s.answerRows.All(ctx, tx, query.Args{"session_id": id, "seq": seq})
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	return seq, turns, err
}

func (s *store) appendIn(ctx context.Context, tx *sqlate.Tx, id string, turn agent.Turn, model *string) (Session, error) {
	items := turn.Items()
	raw, err := json.Marshal(Items(items))
	if err != nil {
		return Session{}, err
	}
	touched, _, err := s.touch.One(ctx, tx, query.Args{"id": id})
	if errors.Is(err, sql.ErrNoRows) {
		return Session{}, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
	}
	if err != nil {
		return Session{}, err
	}
	args := saidArgs(items).With("session_id", id).With("items", string(raw)).With("model", nil)
	if model != nil {
		args["model"] = *model
	}
	if _, err := s.appendTurn.Exec(ctx, tx, args); err != nil {
		return Session{}, err
	}
	return touched, nil
}

func (s *store) sessionsOf(ctx context.Context, contextIDs []string) ([]sessionID, error) {
	return s.sessionIDs.All(ctx, s.db, query.Args{"context_ids": contextIDs})
}

func (s *store) chunksOf(ctx context.Context, sha256 string) ([]chunkRow, error) {
	return s.chunks.All(ctx, s.db, query.Args{"sha256": sha256})
}

type sent struct {
	took    bool
	main    bool
	pending []pendingCall
	message QueuedMessage
}

func (s *store) send(ctx context.Context, contextID, id, holder string, in SendMessage, lease time.Duration) (sent, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (sent, error) {
		var name any
		if in.To == "" {
			name = opening(in.Text)
		}
		n, err := s.lockSession.Exec(ctx, tx, query.Args{"id": id, "context_id": contextID, "opening": name})
		if err != nil {
			return sent{}, err
		}
		if n == 0 {
			return sent{}, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
		}
		var (
			child  any
			status ChildStatus
		)
		if in.To != "" {
			row, err := s.subagent.One(ctx, tx, query.Args{"id": in.To, "parent_session_id": id})
			if errors.Is(err, sql.ErrNoRows) {
				return sent{}, fmt.Errorf("%w: %s", ErrSubagentNotFound, in.To)
			}
			if err != nil {
				return sent{}, err
			}
			child, status = in.To, row.Status
		}
		held := status == ChildRunning || status == ChildPaused
		args := query.Args{"id": id, "context_id": contextID, "holder": holder, "lease": lease}
		var took int64
		if !held {
			if took, err = s.takeLease.Exec(ctx, tx, args); err != nil {
				return sent{}, err
			}
		}
		var pending []pendingCall
		if took == 0 && in.Interrupt && status != ChildRunning {
			if pending, err = s.pendingIn(ctx, tx, id); err != nil {
				return sent{}, err
			}
			pending = undecided(pending)
			if len(pending) > 0 {
				if took, err = s.takeDecide.Exec(ctx, tx, args); err != nil {
					return sent{}, err
				}
			}
			if took == 0 {
				pending = nil
			}
		}
		message, _, err := s.queue.One(ctx, tx, query.Args{"id": uuid.NewV7().String(), "session_id": id, "text": in.Text, "interrupt": in.Interrupt, "child_session_id": child})
		if err != nil {
			return sent{}, err
		}
		return sent{took: took == 1, main: !held, pending: pending, message: message}, nil
	}, nil)
}

func (s *store) take(ctx context.Context, id, holder string, lease time.Duration, pick func(queuedRow) bool) ([]queuedRow, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) ([]queuedRow, error) {
		if err := s.holdIn(ctx, tx, id, holder, lease); err != nil {
			return nil, err
		}
		queued, err := s.queuedRows.All(ctx, tx, query.Args{"session_id": id})
		if err != nil {
			return nil, err
		}
		var (
			taken []queuedRow
			ids   []string
		)
		for _, m := range queued {
			if pick(m) {
				taken = append(taken, m)
				ids = append(ids, m.ID)
			}
		}
		if len(taken) == 0 {
			return taken, nil
		}
		_, err = s.markTaken.Exec(ctx, tx, query.Args{"holder": holder, "session_id": id, "ids": ids})
		return taken, err
	}, nil)
}

func (s *store) ready(ctx context.Context, id string) (bool, error) {
	queued, err := s.queuedRows.All(ctx, s.db, query.Args{"session_id": id})
	if err != nil {
		return false, err
	}
	return slices.ContainsFunc(queued, func(m queuedRow) bool { return !m.held() }), nil
}

func (s *store) settle(ctx context.Context, id, holder string, lease time.Duration) (bool, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (bool, error) {
		if err := s.holdIn(ctx, tx, id, holder, lease); err != nil {
			return false, err
		}
		queued, err := s.queuedRows.All(ctx, tx, query.Args{"session_id": id})
		if err != nil || slices.ContainsFunc(queued, func(m queuedRow) bool { return !m.held() }) {
			return false, err
		}
		_, err = s.freeLease.Exec(ctx, tx, query.Args{"id": id, "holder": holder})
		return err == nil, err
	}, nil)
}

func (s *store) holdIn(ctx context.Context, tx *sqlate.Tx, id, holder string, lease time.Duration) error {
	n, err := s.renewLease.Exec(ctx, tx, query.Args{"id": id, "holder": holder, "lease": lease})
	if err != nil {
		return err
	}
	if n == 0 {
		return errLeaseLost
	}
	return nil
}

func (s *store) takeIn(ctx context.Context, tx *sqlate.Tx, id, holder string, lease time.Duration, taken []queuedRow) error {
	if err := s.holdIn(ctx, tx, id, holder, lease); err != nil {
		return err
	}
	if len(taken) == 0 {
		return nil
	}
	ids := make([]string, len(taken))
	for i, m := range taken {
		ids[i] = m.ID
	}
	_, err := s.dequeue.Exec(ctx, tx, query.Args{"session_id": id, "ids": ids})
	return err
}

func (s *store) release(ctx context.Context, id, holder string) error {
	_, err := s.freeLease.Exec(ctx, s.db, query.Args{"id": id, "holder": holder})
	return err
}

func (s *store) insertRuleIn(ctx context.Context, tx *sqlate.Tx, contextID string, in CreateRule) (Rule, error) {
	args := query.Args{"id": uuid.NewV7().String(), "context_id": contextID, "tool": in.Tool, "argument": nil, "argument_values": nil, "effect": string(in.Effect)}
	if in.Argument != "" {
		raw, err := json.Marshal(in.Values)
		if err != nil {
			return Rule{}, err
		}
		args["argument"], args["argument_values"] = in.Argument, string(raw)
	}
	added, _, err := s.addRule.One(ctx, tx, args)
	if errors.Is(err, sqlate.ErrForeignKeyViolation) {
		return Rule{}, fmt.Errorf("%w: %s", ErrContextNotFound, contextID)
	}
	if err != nil {
		return Rule{}, err
	}
	return added.rule(), nil
}

func (s *store) deleteRuleIn(ctx context.Context, tx *sqlate.Tx, contextID, id string) (Rule, error) {
	found, err := s.ruleRows.One(ctx, tx, query.Args{"id": id, "context_id": contextID})
	if errors.Is(err, sql.ErrNoRows) {
		return Rule{}, fmt.Errorf("%w: %s", ErrRuleNotFound, id)
	}
	if err != nil {
		return Rule{}, err
	}
	n, err := s.removeRule.Exec(ctx, tx, query.Args{"id": id, "context_id": contextID})
	if err != nil {
		return Rule{}, err
	}
	if n == 0 {
		return Rule{}, fmt.Errorf("%w: %s", ErrRuleNotFound, id)
	}
	return found.rule(), nil
}

func (s *store) path(ctx context.Context, contextID string) ([]pathRule, error) {
	return s.pathRows.All(ctx, s.db, query.Args{"context_id": contextID})
}

func (s *store) pendingIn(ctx context.Context, tx *sqlate.Tx, id string) ([]pendingCall, error) {
	pending, err := s.pendingRows.All(ctx, tx, query.Args{"session_id": id})
	if err != nil {
		return nil, err
	}
	for i, p := range pending {
		pending[i].call = p.CallID
		if p.SessionID == id {
			continue
		}
		pending[i].Agent = new(p.SessionID)
		if p.ParentCallID != nil {
			pending[i].CallID = childCall(*p.ParentCallID, p.CallID)
		}
	}
	return pending, nil
}

func undecided(pending []pendingCall) []pendingCall {
	return slices.DeleteFunc(pending, func(p pendingCall) bool { return p.Decision != "" })
}

func childCall(parentCallID, callID string) string {
	return parentCallID + "/" + callID
}

func calls(pending []pendingCall) []Interaction {
	out := make([]Interaction, len(pending))
	for i, p := range pending {
		out[i] = p.Interaction
	}
	return out
}

func (s *store) addPendingIn(ctx context.Context, tx *sqlate.Tx, id string, pending []Interaction) error {
	for i, p := range pending {
		args := query.Args{"id": p.ID, "session_id": id, "position": i, "call_id": p.CallID, "tool": p.Name, "arguments": p.Arguments}
		if _, err := s.addPending.Exec(ctx, tx, args); err != nil {
			return err
		}
	}
	return nil
}

type turnsOf func(session string) ([]Turn, error)

func (s *store) open(ctx context.Context, contextID, id, holder string, lease time.Duration, check func(pending []pendingCall, stopped turnsOf) error) error {
	_, err := s.db.Transact(ctx, func(tx *sqlate.Tx) (struct{}, error) {
		n, err := s.lockSession.Exec(ctx, tx, query.Args{"id": id, "context_id": contextID, "opening": nil})
		if err != nil {
			return struct{}{}, err
		}
		if n == 0 {
			return struct{}{}, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
		}
		pending, err := s.pendingIn(ctx, tx, id)
		if err != nil {
			return struct{}{}, err
		}
		pending = undecided(pending)
		if len(pending) == 0 {
			return struct{}{}, fmt.Errorf("%w: %s", ErrNothingPending, id)
		}
		stopped := func(session string) ([]Turn, error) {
			return s.turnRows.All(ctx, tx, query.Args{"session_id": session})
		}
		if err := check(pending, stopped); err != nil {
			return struct{}{}, err
		}
		took, err := s.takeDecide.Exec(ctx, tx, query.Args{"id": id, "context_id": contextID, "holder": holder, "lease": lease})
		if err != nil {
			return struct{}{}, err
		}
		if took == 0 {
			return struct{}{}, fmt.Errorf("%w: %s", ErrSessionBusy, id)
		}
		return struct{}{}, nil
	}, nil)
	return err
}

func (s *store) decideIn(ctx context.Context, tx *sqlate.Tx, id string, r *resumption, call DecidedCall, note string) error {
	args := query.Args{
		"decision": call.Decision, "note": nil, "decision_id": r.id, "decided_at": r.at, "request_id": nil, "rule_id": nil,
		"id": call.InteractionID, "session_id": id,
	}
	if note != "" {
		args["note"] = note
	}
	if r.request != "" {
		args["request_id"] = r.request
	}
	if call.RuleID != "" {
		args["rule_id"] = call.RuleID
	}
	n, err := s.decideCall.Exec(ctx, tx, args)
	if err != nil {
		return err
	}
	if n == 0 {
		return fmt.Errorf("chat: interaction %s is no longer pending", call.InteractionID)
	}
	return nil
}

func (s *store) startChild(ctx context.Context, parent, callID, contextID, name, instruction string) (Session, error) {
	turn, err := s.callTurn.One(ctx, s.db, query.Args{"session_id": parent, "call_id": callID})
	if err != nil {
		return Session{}, err
	}
	args := query.Args{
		"id": uuid.NewV7().String(), "context_id": contextID, "parent_session_id": parent, "parent_turn_seq": turn.Seq,
		"parent_call_id": callID, "name": name, "instruction": instruction,
	}
	created, _, err := s.createChild.One(ctx, s.db, args)
	switch {
	case errors.Is(err, sqlate.ErrForeignKeyViolation):
		return Session{}, fmt.Errorf("%w: %s", ErrContextNotFound, contextID)
	case errors.Is(err, sqlate.ErrUniqueViolation):
		return Session{}, fmt.Errorf("call %s already started its sub-agent", callID)
	}
	return created, err
}

func (s *store) endChild(ctx context.Context, id string, status ChildStatus, itemID, result string) (string, error) {
	args := query.Args{"id": id, "status": string(status), "item_id": nil}
	if itemID != "" {
		args["item_id"] = itemID
	}
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (string, error) {
		n, err := s.endRun.Exec(ctx, tx, args)
		if err != nil || n == 0 || result == "" {
			return "", err
		}
		return s.keepIn(ctx, tx, id, result)
	}, nil)
}

func (s *store) child(ctx context.Context, parent, id string) (childRun, error) {
	run, err := s.childRun.One(ctx, s.db, query.Args{"id": id, "parent_session_id": parent})
	run.ID = id
	return run, err
}

func (s *store) resumeChild(ctx context.Context, parent, id, instruction string) (bool, error) {
	n, err := s.resumeRun.Exec(ctx, s.db, query.Args{"id": id, "parent_session_id": parent, "instruction": instruction})
	return n == 1, err
}

func (s *store) pauseIn(ctx context.Context, tx *sqlate.Tx, id string) error {
	n, err := s.pauseRun.Exec(ctx, tx, query.Args{"id": id})
	if err == nil && n == 0 {
		err = fmt.Errorf("chat: child session %s is no longer running", id)
	}
	return err
}

func (s *store) continueChild(ctx context.Context, parent, id string) error {
	n, err := s.continueRun.Exec(ctx, s.db, query.Args{"id": id, "parent_session_id": parent})
	if err == nil && n == 0 {
		err = fmt.Errorf("chat: child session %s is no longer paused", id)
	}
	return err
}

func (s *store) deferIn(ctx context.Context, tx *sqlate.Tx, parent, id, decision string) error {
	_, err := s.deferRun.Exec(ctx, tx, query.Args{"id": id, "parent_session_id": parent, "decision_id": decision})
	return err
}

func (s *store) decided(ctx context.Context, id, decision string) ([]decidedRow, error) {
	return s.decidedRows.All(ctx, s.db, query.Args{"session_id": id, "decision_id": decision})
}

func (s *store) held(ctx context.Context, parent string) ([]heldRow, error) {
	return s.heldRows.All(ctx, s.db, query.Args{"parent_session_id": parent})
}

func (s *store) cutChild(ctx context.Context, id, result string) (string, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (string, error) {
		n, err := s.cutRun.Exec(ctx, tx, query.Args{"id": id})
		if err != nil || n == 0 {
			return "", err
		}
		return s.keepIn(ctx, tx, id, result)
	}, nil)
}

func (s *store) keepIn(ctx context.Context, tx *sqlate.Tx, id, result string) (string, error) {
	held := uuid.NewV7().String()
	_, err := s.addResult.Exec(ctx, tx, query.Args{"id": held, "session_id": id, "result": result})
	return held, err
}

func (s *store) deliverIn(ctx context.Context, tx *sqlate.Tx, parent string, ids []string) error {
	_, err := s.deliverRuns.Exec(ctx, tx, query.Args{"parent_session_id": parent, "ids": ids})
	return err
}

func (s *store) relay(ctx context.Context, contextID, id, child, text string) error {
	_, err := s.db.Transact(ctx, func(tx *sqlate.Tx) (struct{}, error) {
		n, err := s.lockSession.Exec(ctx, tx, query.Args{"id": id, "context_id": contextID, "opening": nil})
		if err != nil {
			return struct{}{}, err
		}
		if n == 0 {
			return struct{}{}, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
		}
		_, _, err = s.queue.One(ctx, tx, query.Args{"id": uuid.NewV7().String(), "session_id": id, "text": text, "interrupt": false, "child_session_id": child})
		return struct{}{}, err
	}, nil)
	return err
}
