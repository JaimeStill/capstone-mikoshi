package chat

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
	"uuid"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/sdk/agent"
)

// Options is the policy the service is built with: ReadTextCap, the most
// bytes of chunk text one call of the read tool returns; ExtractTextCap,
// the most bytes of chunk text one extraction sends the model;
// EventTextCap, the most bytes of answer text one turn's ChatTurnCommitted
// carries; SaidLimit, how long one statement of [Service.Said] may take;
// Reads, the default and most items one call of the list tool,
// and events one call of the history tool, returns; and the agent a
// message is answered through: Agent, go-ai's client of the agent
// endpoint, nil when none is configured, so [Service.Begin] refuses every
// message, and [Service.Extract] every extraction, with ErrNoAgent; Model,
// the model it calls; Instructions, the system prompt, to which the main
// agent's instructions add the sub-agents' paragraph, while a sub-agent's
// are Instructions alone; MaxCalls, the most model calls one answer, or
// one sub-agent, makes; MaxSubagents, the most sub-agents one answer runs
// at once, a paused one not counted; and Lease, how long a session's lease
// lasts from its take or its latest renewal.
type Options struct {
	ReadTextCap    int
	ExtractTextCap int
	EventTextCap   int
	SaidLimit      time.Duration
	Reads          web.Limits
	Agent          *ai.Client
	Model          string
	Instructions   string
	MaxCalls       int
	MaxSubagents   int
	Lease          time.Duration
}

// Service is the chat domain service: the layer's public API, the
// sessions' create, reads, and save and unsave, the session store the
// agent loop reads a session's items from and appends its turns to, every
// operation delegated to the store, and the tools a session's agent calls
// over its context. It is an agent.Store.
type Service struct {
	store   *store
	tree    *contexts.Service
	scope   *items.Service
	finder  *search.Service
	events  *Recorder
	history messaging.History
	policy  Options
	model   servedModel
	live    sync.Map
}

type servedModel struct {
	mu    sync.Mutex
	known bool
	name  string
}

// New constructs the service over the database the domains share, the
// contexts service it reads a session's context through, the items and
// search services the tools read a context through, events, the recorder
// its appends emit their events through, and history, the event stream
// the history tool reads, under its policy. It panics on a nil items or
// search service or a nil history, a ReadTextCap, an
// ExtractTextCap, or an EventTextCap below 1, a SaidLimit not positive,
// Reads with a DefaultSize
// below 1 or a MaxSize below it, or, with an Agent, an empty Model, a
// MaxCalls or a MaxSubagents below 1, or a Lease not positive.
// Construction compiles and binds the statements and performs no I/O.
func New(db *data.Database, tree *contexts.Service, scope *items.Service, finder *search.Service, events *Recorder, history messaging.History, policy Options) *Service {
	switch {
	case scope == nil:
		panic("chat: New requires an items service")
	case finder == nil:
		panic("chat: New requires a search service")
	case history == nil:
		panic("chat: New requires a history")
	case policy.ReadTextCap < 1:
		panic("chat: New requires a positive ReadTextCap")
	case policy.ExtractTextCap < 1:
		panic("chat: New requires a positive ExtractTextCap")
	case policy.EventTextCap < 1:
		panic("chat: New requires a positive EventTextCap")
	case policy.SaidLimit <= 0:
		panic("chat: New requires a positive SaidLimit")
	case policy.Reads.DefaultSize < 1 || policy.Reads.MaxSize < policy.Reads.DefaultSize:
		panic("chat: New requires Reads with a positive DefaultSize and a MaxSize at least it")
	case policy.Agent != nil && policy.Model == "":
		panic("chat: New requires a Model with an Agent")
	case policy.Agent != nil && policy.MaxCalls < 1:
		panic("chat: New requires a positive MaxCalls with an Agent")
	case policy.Agent != nil && policy.MaxSubagents < 1:
		panic("chat: New requires a positive MaxSubagents with an Agent")
	case policy.Agent != nil && policy.Lease <= 0:
		panic("chat: New requires a positive Lease with an Agent")
	}
	return &Service{store: newStore(db), tree: tree, scope: scope, finder: finder, events: events, history: history, policy: policy}
}

// Create creates a session under the context with the given id, with an
// id the service mints, unsaved and with no turns, and returns it as the
// read presents it, emitting its ChatSessionCreated in the create's
// transaction. A malformed id is ErrValidation and an unknown context
// ErrContextNotFound.
func (s *Service) Create(ctx context.Context, contextID string) (Session, error) {
	if _, err := uuid.Parse(contextID); err != nil {
		return Session{}, fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	return s.store.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (Session, error) {
		created, err := s.store.insertIn(ctx, tx, contextID)
		if err != nil {
			return Session{}, err
		}
		raiseSession(ctx, q, ChatSessionCreated, created)
		return created, nil
	}), nil)
}

// Sessions returns one page of the sessions of the context with the given
// id, newest first, and the read's paging, honoring the parsed query's
// page or cursor and size. The read takes no sort or filter, and a request
// naming one is ErrValidation, as is a malformed id. An unknown context is
// ErrContextNotFound. A cursor that did not come from this read unwraps
// to query.ErrDirectives.
func (s *Service) Sessions(ctx context.Context, contextID string, q web.Query) ([]Session, web.Paging, error) {
	if _, err := uuid.Parse(contextID); err != nil {
		return nil, web.Paging{}, fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	if len(q.Sort) > 0 || len(q.Filters) > 0 {
		return nil, web.Paging{}, fmt.Errorf("%w: sessions are read newest first and take no sort or filter", ErrValidation)
	}
	if _, err := s.tree.Find(ctx, contextID); errors.Is(err, sql.ErrNoRows) {
		return nil, web.Paging{}, fmt.Errorf("%w: %s", ErrContextNotFound, contextID)
	} else if err != nil {
		return nil, web.Paging{}, err
	}
	return s.store.page(ctx, contextID, q)
}

// AllSessions returns one page of the sessions of every context, the
// latest active first, each with its context's path and whether it waits
// on a person's decision, and the read's paging, honoring the parsed
// query's page or cursor and size. A session that becomes active while a
// person pages moves ahead of the cursor, so no page repeats it and a read
// from the start finds it.
//
// Two filters narrow it. "context", a context's id, leaves the sessions of
// that context and of every one beneath it; a malformed id is
// ErrValidation, and a context that does not exist ErrContextNotFound.
// "q", at most 200 characters, leaves the sessions whose name and whose
// contexts' names, the first of the path left out since every session has
// it, together hold each of its words, in any case and with its accents as
// they are, as the search's lexical ranking matches words. An empty value
// is one left out. Any other filter, one with an operator or several
// values, and a sort are ErrValidation. A cursor that did not come from
// this read unwraps to query.ErrDirectives; it continues the read it came
// from only with the same filters.
func (s *Service) AllSessions(ctx context.Context, q web.Query) ([]ListedSession, web.Paging, error) {
	if len(q.Sort) > 0 {
		return nil, web.Paging{}, fmt.Errorf("%w: sessions are read latest active first and take no sort", ErrValidation)
	}
	f, err := sessionFilterOf(q.Filters)
	if err != nil {
		return nil, web.Paging{}, err
	}
	return s.store.pageAll(ctx, q, f)
}

type sessionFilter struct {
	contextID string
	words     []string
}

func (f sessionFilter) patterns() []string {
	out := make([]string, len(f.words))
	for i, word := range f.words {
		out[i] = pattern(word)
	}
	return out
}

func pattern(word string) string { return "%" + literal.Replace(word) + "%" }

var literal = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

func sessionFilterOf(filters []web.Filter) (sessionFilter, error) {
	var f sessionFilter
	for _, by := range filters {
		if by.Op != "" || len(by.Values) != 1 {
			return sessionFilter{}, fmt.Errorf("%w: %s takes one value and no operator", ErrValidation, by.Field)
		}
		switch value := by.Values[0]; by.Field {
		case "context":
			if value == "" {
				continue
			}
			id, err := uuid.Parse(value)
			if err != nil {
				return sessionFilter{}, fmt.Errorf("%w: context must be a UUID", ErrValidation)
			}
			f.contextID = id.String()
		case "q":
			if !utf8.ValidString(value) || strings.ContainsRune(value, 0) {
				return sessionFilter{}, fmt.Errorf("%w: q must be text", ErrValidation)
			}
			if utf8.RuneCountInString(value) > filterLength {
				return sessionFilter{}, fmt.Errorf("%w: q must be at most %d characters", ErrValidation, filterLength)
			}
			f.words = strings.Fields(value)
		default:
			return sessionFilter{}, fmt.Errorf("%w: the filters are context and q alone", ErrValidation)
		}
	}
	return f, nil
}

// Find returns the session with the given id, within the context with the
// given id, with its turns, oldest first, read in one transaction, each
// turn's citations resolved from the session's items through that turn. A
// user message whose JSON is the result of one of the session's
// sub-agents reads as a [SubagentResult], and one the service redirected
// from one of them as a [RedirectedMessage]; the stored items, which the
// model receives, are unchanged. A malformed id is ErrValidation, and a
// session that does not exist, or belongs to another context,
// ErrSessionNotFound.
func (s *Service) Find(ctx context.Context, contextID, id string) (Transcript, error) {
	if err := ids(contextID, id); err != nil {
		return Transcript{}, err
	}
	t, err := s.store.transcript(ctx, contextID, id)
	if err != nil {
		return Transcript{}, err
	}
	citeTurns(t.Turns)
	presentTurns(t.Turns, t.Children)
	return t, nil
}

// FindChild returns the child session with the given id, a sub-agent of
// the session with the given parent id within the context with the given
// id, as the session read's children list it, with its turns, oldest
// first, read in one transaction, each turn's citations resolved from the
// child's items through that turn. A malformed id is ErrValidation; a
// parent session that does not exist, belongs to another context, or is
// itself a child, ErrSessionNotFound; and an id that names no child of
// the parent, ErrSubagentNotFound.
func (s *Service) FindChild(ctx context.Context, contextID, parent, id string) (ChildTranscript, error) {
	if err := ids(contextID, parent); err != nil {
		return ChildTranscript{}, err
	}
	if _, err := uuid.Parse(id); err != nil {
		return ChildTranscript{}, fmt.Errorf("%w: child session id must be a UUID", ErrValidation)
	}
	t, err := s.store.childTranscript(ctx, contextID, parent, id)
	if err != nil {
		return ChildTranscript{}, err
	}
	citeTurns(t.Turns)
	return t, nil
}

func citeTurns(turns []Turn) {
	var session []protocol.Item
	for i := range turns {
		session = append(session, turns[i].Items...)
		turns[i].Citations = cite(answerText(turns[i].Items), session)
	}
}

const (
	openingLength = 80
	nameLength    = 200
	filterLength  = 200
)

func oneLine(text string) string { return strings.Join(strings.Fields(text), " ") }

func opening(text string) string {
	line := []rune(oneLine(text))
	if len(line) <= openingLength {
		return string(line)
	}
	return strings.TrimRight(string(line[:openingLength-1]), " ") + "…"
}

// Rename names the session with the given id, within the context with the
// given id, and returns it as the read presents it. A session's first
// message to the main agent names it with its beginning, on one line, cut
// to 80 characters; a name a person gives stands from then on, given
// before that message too. The name is kept on one line, each run of white
// space one space. Renaming leaves the session's last activity as it was.
// A rename emits its ChatSessionRenamed in its transaction; one to the
// name the session has returns the session and changes and emits nothing.
// A malformed id, a blank name, and one of more than 200 characters
// are ErrValidation, and a session that does not exist, belongs to
// another context, or is a child session, ErrSessionNotFound.
func (s *Service) Rename(ctx context.Context, contextID, id string, in RenameSession) (Session, error) {
	if err := ids(contextID, id); err != nil {
		return Session{}, err
	}
	name := oneLine(in.Name)
	switch n := utf8.RuneCountInString(name); {
	case n == 0:
		return Session{}, fmt.Errorf("%w: name must not be blank", ErrValidation)
	case n > nameLength:
		return Session{}, fmt.Errorf("%w: name must be at most %d characters", ErrValidation, nameLength)
	}
	return s.store.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (Session, error) {
		renamed, changed, err := s.store.setNameIn(ctx, tx, contextID, id, name)
		if err != nil {
			return Session{}, err
		}
		if changed {
			raiseSession(ctx, q, ChatSessionRenamed, renamed)
		}
		return renamed, nil
	}), nil)
}

// Delete deletes the session with the given id, within the context with
// the given id, saved or not, with its turns, queued messages, pending
// calls, and sub-agents, as a context's delete does its sessions. The
// analyses saved from it stay. The deletion emits its ChatSessionDeleted
// in its transaction. A session an answer holds is
// ErrSessionBusy, and the answer goes on; one whose answer waits on a
// person's decision is held by none, and is deleted. A malformed id is
// ErrValidation, and a session that does not exist, belongs to another
// context, or is a child session, ErrSessionNotFound.
func (s *Service) Delete(ctx context.Context, contextID, id string) error {
	if err := ids(contextID, id); err != nil {
		return err
	}
	_, err := s.store.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (struct{}, error) {
		if err := s.store.deleteIn(ctx, tx, contextID, id); err != nil {
			return struct{}{}, err
		}
		raiseDeleted(ctx, q, contextID, id)
		return struct{}{}, nil
	}), nil)
	return err
}

// Save marks the session with the given id, within the context with the
// given id, saved, a mark a person sets on it that changes nothing else:
// every session is kept until it is deleted, saved or not. A malformed id
// is ErrValidation, and a session that does not exist, or belongs to
// another context, ErrSessionNotFound.
func (s *Service) Save(ctx context.Context, contextID, id string) error {
	if err := ids(contextID, id); err != nil {
		return err
	}
	return s.store.setSaved(ctx, contextID, id, true)
}

// Unsave marks the session with the given id, within the context with the
// given id, unsaved, and changes nothing else. Its refusals are
// [Service.Save]'s.
func (s *Service) Unsave(ctx context.Context, contextID, id string) error {
	if err := ids(contextID, id); err != nil {
		return err
	}
	return s.store.setSaved(ctx, contextID, id, false)
}

const answerMediaType = "text/markdown; charset=utf-8"

// SaveAnswer saves the answer of the turn numbered in.Seq of the session
// with the given id, within the context with the given id, as an analysis
// item, through the items service, and returns the item as its read by id
// presents it. The content is the turn's answer text byte for byte, its
// citation marks as written, with media type text/markdown;
// charset=utf-8, named in.Name, or answer-<seq>.md when it is empty. Its
// origin is the context, the session, the turn's number, the person's
// messages the answer answered, the policy's Instructions, the model that
// served the turn, and the turn's citations, each handle with its
// occurrences, resolved over the session's items through the turn as its
// turn_committed's were. The messages are those in the session's turns
// after the last turn before this one that called no tools and holds no
// decided call's output, through this turn, in order. The served model is
// the one the turn's append recorded, and, for a turn appended before
// turns recorded it, the one the agent endpoint serves the policy's Model
// as now. Saving reads the session without touching it: neither its saved
// flag nor its last activity changes. A malformed id, a turn number below
// 1, a turn with no answer text, and an origin the items service refuses
// are ErrValidation; a session that does not exist, or belongs to another
// context, ErrSessionNotFound; a turn the session does not hold
// ErrTurnNotFound; and a context deleted before the item is created
// ErrContextNotFound.
func (s *Service) SaveAnswer(ctx context.Context, contextID, id string, in SaveAnswer) (items.Item, error) {
	if err := ids(contextID, id); err != nil {
		return items.Item{}, err
	}
	if in.Seq < 1 {
		return items.Item{}, fmt.Errorf("%w: seq must be at least 1", ErrValidation)
	}
	turns, err := s.store.answerTurns(ctx, contextID, id, in.Seq)
	if err != nil {
		return items.Item{}, err
	}
	text := answerText(turns[len(turns)-1].Items)
	if text == "" {
		return items.Item{}, fmt.Errorf("%w: turn %d has no answer text", ErrValidation, in.Seq)
	}
	return s.saveAnswered(ctx, contextID, id, in.Name, text, turns)
}

func (s *Service) saveAnalysis(ctx context.Context, contextID, id, callID string, running storedTurn, name, content string) (items.Item, error) {
	if err := ids(contextID, id); err != nil {
		return items.Item{}, err
	}
	if strings.TrimSpace(content) == "" {
		return items.Item{}, fmt.Errorf("%w: content must not be empty", ErrValidation)
	}
	seq, turns, err := s.store.callTurns(ctx, contextID, id, callID)
	if err != nil {
		return items.Item{}, err
	}
	if len(turns) == 0 || turns[len(turns)-1].Seq != seq {
		running.Seq = seq
		turns = append(turns, running)
	}
	return s.saveAnswered(ctx, contextID, id, name, content, turns)
}

func (s *Service) saveAnswered(ctx context.Context, contextID, id, name, text string, turns []storedTurn) (items.Item, error) {
	var session []protocol.Item
	for _, t := range turns {
		session = append(session, t.Items...)
	}
	turn := turns[len(turns)-1]
	if name == "" {
		name = fmt.Sprintf("answer-%d.md", turn.Seq)
	}
	var model string
	if turn.Model != nil && *turn.Model != "" {
		model = *turn.Model
	} else {
		model = s.served(ctx, s.policy.Model)
	}
	return s.createAnalysis(ctx, items.CreateAnalysis{
		Name:      name,
		MediaType: answerMediaType,
		Origin: items.Origin{
			ContextID:    contextID,
			SessionID:    id,
			TurnSeq:      new(turn.Seq),
			Model:        model,
			SystemPrompt: new(s.policy.Instructions),
			Messages:     asked(turns),
			Citations:    itemCitations(cite(text, session)),
		},
	}, []byte(text))
}

func (s *Service) createAnalysis(ctx context.Context, c items.CreateAnalysis, content []byte) (items.Item, error) {
	item, err := s.scope.CreateAnalysis(ctx, c, content)
	switch {
	case errors.Is(err, items.ErrContextNotFound):
		return items.Item{}, fmt.Errorf("%w: %s", ErrContextNotFound, c.Origin.ContextID)
	case errors.Is(err, items.ErrValidation):
		return items.Item{}, fmt.Errorf("%w: %w", ErrValidation, err)
	}
	return item, err
}

func asked(turns []storedTurn) []string {
	from := 0
	for i, t := range turns[:len(turns)-1] {
		if !slices.ContainsFunc(t.Items, isCall) && !slices.ContainsFunc(t.Items, isOutput) {
			from = i + 1
		}
	}
	out := []string{}
	for _, t := range turns[from:] {
		for _, item := range t.Items {
			m, ok := item.(protocol.Message)
			if !ok || m.Role != protocol.RoleUser {
				continue
			}
			var text strings.Builder
			for _, part := range m.Content {
				if p, ok := part.(protocol.InputText); ok {
					text.WriteString(p.Text)
				}
			}
			out = append(out, text.String())
		}
	}
	return out
}

func isCall(item protocol.Item) bool {
	_, ok := item.(protocol.FunctionCall)
	return ok
}

func isOutput(item protocol.Item) bool {
	_, ok := item.(protocol.FunctionCallOutput)
	return ok
}

func itemCitations(citations []Citation) []items.Citation {
	out := make([]items.Citation, len(citations))
	for i, c := range citations {
		occurrences := make([]items.Occurrence, len(c.Occurrences))
		for j, o := range c.Occurrences {
			occurrences[j] = items.Occurrence{
				ItemID: o.ItemID,
				Source: o.Source,
				Chunk:  items.ChunkKey{SourceTextSHA256: o.Chunk.SourceTextSHA256, Chunker: o.Chunk.Chunker, Index: o.Chunk.Index},
				Span:   items.Span{Start: o.Span.Start, End: o.Span.End},
			}
		}
		out[i] = items.Citation{Handle: c.Handle, Occurrences: occurrences}
	}
	return out
}

func ids(contextID, id string) error {
	if _, err := uuid.Parse(contextID); err != nil {
		return fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	if _, err := uuid.Parse(id); err != nil {
		return fmt.Errorf("%w: session id must be a UUID", ErrValidation)
	}
	return nil
}

// Items returns the items of the session with the given id, its turns'
// items in the order they were appended, read in one transaction: the
// agent.Store read. A malformed id is ErrValidation, and an unknown
// session ErrSessionNotFound.
func (s *Service) Items(ctx context.Context, session string) ([]protocol.Item, error) {
	if _, err := uuid.Parse(session); err != nil {
		return nil, fmt.Errorf("%w: session id must be a UUID", ErrValidation)
	}
	return s.store.items(ctx, session)
}

// Append adds turn to the end of the session with the given id, its items
// in the order agent.Turn.Items gives them, numbered one past the
// session's last turn, moves the session's last activity to now, and
// emits the turn's ChatTurnCommitted, its citations resolved over the
// session's items read after the turn, in one transaction that locks the
// session's row, so appends to one session commit one after another: the
// agent.Store write. A malformed id is ErrValidation, and an unknown
// session ErrSessionNotFound.
func (s *Service) Append(ctx context.Context, session string, turn agent.Turn) error {
	if _, err := uuid.Parse(session); err != nil {
		return fmt.Errorf("%w: session id must be a UUID", ErrValidation)
	}
	_, err := s.commit(ctx, session, turn, interactions(turn), nil, func(ctx context.Context, tx *sqlate.Tx) ([]protocol.Item, error) {
		return s.store.itemsIn(ctx, tx, session)
	}, true)
	return err
}

func (s *Service) commit(ctx context.Context, session string, turn agent.Turn, pending []Interaction, hold func(context.Context, *sqlate.Tx, *event.Queue) error, after func(context.Context, *sqlate.Tx) ([]protocol.Item, error), announce bool) ([]Citation, error) {
	var model *string
	if len(turn.Output) > 0 || turn.Model != "" {
		model = new(s.served(ctx, turn.Model))
	}
	return s.store.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) ([]Citation, error) {
		if hold != nil {
			if err := hold(ctx, tx, q); err != nil {
				return nil, err
			}
		}
		touched, err := s.store.appendIn(ctx, tx, session, turn, model)
		if err != nil {
			return nil, err
		}
		if err := s.store.addPendingIn(ctx, tx, session, pending); err != nil {
			return nil, err
		}
		items, err := after(ctx, tx)
		if err != nil {
			return nil, err
		}
		citations := cite(answerText(turn.Output), items)
		if announce {
			raiseCommitted(ctx, q, touched.ContextID, session, turn, model, citations, s.policy.EventTextCap)
			if len(pending) > 0 {
				raiseRequired(ctx, q, session, pending)
			}
		}
		return citations, nil
	}), nil)
}

func interactions(turn agent.Turn) []Interaction {
	out := make([]Interaction, len(turn.Pending))
	for i, p := range turn.Pending {
		out[i] = Interaction{ID: uuid.NewV7().String(), CallID: p.Call.CallID, Name: p.Call.Name, Arguments: string(p.Arguments)}
	}
	return out
}

func (s *Service) served(ctx context.Context, reported string) string {
	if s.policy.Agent == nil {
		return reported
	}
	s.model.mu.Lock()
	defer s.model.mu.Unlock()
	if !s.model.known {
		s.model.name, s.model.known = s.lookup(ctx)
	}
	if s.model.name == "" {
		return reported
	}
	return s.model.name
}

func (s *Service) lookup(ctx context.Context) (string, bool) {
	ctx, cancel := context.WithTimeout(ctx, lookupAfter)
	defer cancel()
	models, err := s.policy.Agent.Models(ctx)
	if err != nil {
		var refused *ai.APIError
		if !errors.As(err, &refused) {
			return "", false
		}
		switch refused.Status {
		case http.StatusRequestTimeout, http.StatusTooManyRequests:
			return "", false
		}
		return "", refused.Status < http.StatusInternalServerError
	}
	for _, m := range models {
		if m.ID != s.policy.Model {
			continue
		}
		var native struct {
			Root string `json:"root"`
		}
		if err := json.Unmarshal(m.Native, &native); err != nil {
			return "", true
		}
		return native.Root, true
	}
	return "", true
}
