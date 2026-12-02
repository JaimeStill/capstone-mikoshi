package chat

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/standards-lab/go-messaging"

	"github.com/JaimeStill/capstone-mikoshi/cursor"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
)

const (
	historyTool = "history"
	resetType   = "mikoshi.database.reset"
)

var historyTypes = []string{
	contexts.ContextCreated.Type(),
	contexts.ContextRenamed.Type(),
	contexts.ContextMoved.Type(),
	contexts.ContextDeleted.Type(),
	items.ItemCreated.Type(),
	items.ItemDeleted.Type(),
	items.ContextItemAdded.Type(),
	items.ContextItemRemoved.Type(),
	ChatTurnCommitted.Type(),
	ChatRuleAdded.Type(),
	ChatRuleRemoved.Type(),
	ChatInteractionDecided.Type(),
	ingest.BatchCommitted.Type(),
	ingest.Ingested.Type(),
	ingest.IngestEnded.Type(),
}

const historyDescription = `Read what happened in this chat's context, newest first, from the service's event stream: each event's sequence, type, subject, time, and data. An event is returned when its subject is a context of this context's subtree or an item the context covers, as they stand now; when it is a content event, a batch committed, an ingest, or an ingest's end, whose subject, a SHA-256, is the content of an item the context covers now; when it is a decision in a session of one of those contexts; or when it is the deletion of a context or item that entered this context's scope after the latest database reset, a context created or moved under it or an item added to it. History begins after the latest database reset. Two deletions are missed: one of something that entered scope before the oldest event the stream keeps, and one of an item only a query context's filter selected. A turn's event leaves out its answer text. Narrow the read by event types and by a time range, since and until, inclusive, on each event's time. Pass the next cursor a page returns, as it is, to read the events before it. A cursor from before the event stream was recreated, or of any other form, is refused: read again without a cursor.`

var historyParameters = func() string {
	enum, err := json.Marshal(historyTypes)
	if err != nil {
		panic(err)
	}
	return `{
  "type": "object",
  "properties": {
    "types": {"type": "array", "items": {"type": "string", "enum": ` + string(enum) + `}, "description": "The event types to return; every type when absent."},
    "since": {"type": "string", "format": "date-time", "description": "An RFC 3339 time; only events at or after it."},
    "until": {"type": "string", "format": "date-time", "description": "An RFC 3339 time; only events at or before it."},
    "cursor": {"type": "string", "description": "The next cursor of the page before; absent for the first page."},
    "size": {"type": "integer", "minimum": 1, "description": "The number of events to return; the default when absent."}
  },
  "additionalProperties": false
}`
}()

type historyArgs struct {
	Types  []string `json:"types"`
	Since  string   `json:"since"`
	Until  string   `json:"until"`
	Cursor string   `json:"cursor"`
	Size   int      `json:"size"`
}

type historyOutput struct {
	Events []historyEvent `json:"events"`
	Next   string         `json:"next,omitempty"`
}

type historyEvent struct {
	Sequence uint64         `json:"sequence"`
	Type     string         `json:"type"`
	Subject  string         `json:"subject"`
	Time     time.Time      `json:"time"`
	Data     jsontext.Value `json:"data"`
}

type historyRange struct {
	types        []string
	since, until time.Time
	cursor       *cursor.Position
	size         int
}

func (b *binding) history(ctx context.Context, args jsontext.Value) (string, error) {
	var a historyArgs
	if err := decodeArgs(historyTool, args, &a); err != nil {
		return "", err
	}
	r, err := b.historyRange(a)
	if err != nil {
		return "", fmt.Errorf("history: %w", err)
	}
	stream := b.service.history
	info, err := stream.Info(ctx)
	if err != nil {
		return "", fmt.Errorf("history: read the stream's info: %w", err)
	}
	var before uint64
	if r.cursor != nil {
		if !r.cursor.Of(info.Created) {
			return "", errors.New("history: the cursor is from an event stream since recreated, whose sequences name other events; read again without a cursor")
		}
		before = r.cursor.Sequence
	}
	var reset uint64
	for e, err := range stream.Scan(ctx, messaging.ScanOptions{Types: []string{resetType}, HeadersOnly: true}) {
		if err != nil {
			return "", fmt.Errorf("history: read the stream: %w", err)
		}
		reset = e.Sequence
	}
	if before != 0 && before <= reset {
		return "", errors.New("history: the cursor is at or before the latest database reset, where history begins")
	}
	scope, err := b.historyScope(ctx, r, reset)
	if err != nil {
		return "", fmt.Errorf("history: %w", err)
	}
	var kept []uint64
	for e, err := range stream.Scan(ctx, messaging.ScanOptions{Types: r.types, After: reset, Before: before, HeadersOnly: true}) {
		if err != nil {
			return "", fmt.Errorf("history: read the stream: %w", err)
		}
		if !r.holds(e.Event.Type, e.Event.Time) || !scope.holds(e.Event.Type, e.Event.Subject) {
			continue
		}
		kept = append(kept, e.Sequence)
		if len(kept) > r.size+1 {
			kept = kept[1:]
		}
	}
	out := historyOutput{Events: []historyEvent{}}
	if len(kept) > r.size {
		kept = kept[1:]
		out.Next = cursor.Position{Created: info.Created, Sequence: kept[0]}.String()
	}
	for _, seq := range slices.Backward(kept) {
		e, err := stream.Get(ctx, seq)
		if err != nil {
			return "", fmt.Errorf("history: read event %d: %w", seq, err)
		}
		data, err := eventData(e.Event.Type, e.Event.Data)
		if err != nil {
			return "", fmt.Errorf("history: event %d: %w", seq, err)
		}
		out.Events = append(out.Events, historyEvent{Sequence: seq, Type: e.Event.Type, Subject: e.Event.Subject, Time: e.Event.Time, Data: data})
	}
	return encode(out)
}

func (b *binding) historyRange(a historyArgs) (historyRange, error) {
	r := historyRange{types: a.Types, size: a.Size}
	limits := b.service.policy.Reads
	switch {
	case r.size == 0:
		r.size = limits.DefaultSize
	case r.size < 0 || r.size > limits.MaxSize:
		return historyRange{}, fmt.Errorf("size must be between 1 and %d", limits.MaxSize)
	}
	for _, t := range a.Types {
		if !slices.Contains(historyTypes, t) {
			return historyRange{}, fmt.Errorf("type %q is not one of the event types: %s", t, strings.Join(historyTypes, ", "))
		}
	}
	var err error
	if r.since, err = rfc3339("since", a.Since); err != nil {
		return historyRange{}, err
	}
	if r.until, err = rfc3339("until", a.Until); err != nil {
		return historyRange{}, err
	}
	if !r.since.IsZero() && !r.until.IsZero() && r.until.Before(r.since) {
		return historyRange{}, errors.New("until must not be before since")
	}
	if a.Cursor != "" {
		p, err := cursor.Parse(a.Cursor)
		if err != nil || p.Sequence == 0 {
			return historyRange{}, fmt.Errorf("the cursor %q is not a next cursor this history returned; read again without a cursor", a.Cursor)
		}
		r.cursor = &p
	}
	return r, nil
}

func rfc3339(name, value string) (time.Time, error) {
	if value == "" {
		return time.Time{}, nil
	}
	t, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return time.Time{}, fmt.Errorf("%s must be an RFC 3339 time, such as 2026-01-02T15:04:05Z: %q", name, value)
	}
	return t, nil
}

func (r historyRange) wants(typ string) bool {
	return len(r.types) == 0 || slices.Contains(r.types, typ)
}

func (r historyRange) holds(typ string, at time.Time) bool {
	switch {
	case !slices.Contains(historyTypes, typ):
		return false
	case !r.since.IsZero() && at.Before(r.since):
		return false
	case !r.until.IsZero() && at.After(r.until):
		return false
	}
	return true
}

type historyScope struct {
	current  map[string]bool
	contents map[string]bool
	sessions map[string]bool
	entered  map[string]bool
}

func (s historyScope) holds(typ, subject string) bool {
	switch typ {
	case ChatInteractionDecided.Type():
		return s.sessions[subject]
	case contexts.ContextDeleted.Type(), items.ItemDeleted.Type():
		return s.entered[subject]
	case ingest.BatchCommitted.Type(), ingest.Ingested.Type(), ingest.IngestEnded.Type():
		return s.contents[subject]
	}
	return s.current[subject]
}

func (b *binding) historyScope(ctx context.Context, r historyRange, reset uint64) (historyScope, error) {
	nodes, err := b.service.tree.Subtree(ctx, b.contextID)
	if err != nil {
		return historyScope{}, err
	}
	covered, err := b.service.scope.Scope(ctx, b.contextID, nil)
	if err != nil {
		return historyScope{}, err
	}
	scope := historyScope{current: map[string]bool{}, contents: map[string]bool{}, sessions: map[string]bool{}, entered: map[string]bool{}}
	contextIDs := make([]string, len(nodes))
	for i, n := range nodes {
		contextIDs[i] = n.ID
		scope.current[n.ID] = true
	}
	for _, it := range covered {
		scope.current[it.ID] = true
		scope.contents[it.SHA256] = true
	}
	if r.wants(ChatInteractionDecided.Type()) {
		sessions, err := b.service.store.sessionsOf(ctx, contextIDs)
		if err != nil {
			return historyScope{}, err
		}
		for _, s := range sessions {
			scope.sessions[s.ID] = true
		}
	}
	if r.wants(contexts.ContextDeleted.Type()) || r.wants(items.ItemDeleted.Type()) {
		if err := b.enteredScope(ctx, reset, scope.entered); err != nil {
			return historyScope{}, err
		}
	}
	return scope, nil
}

func (b *binding) enteredScope(ctx context.Context, reset uint64, entered map[string]bool) error {
	r := scopeReplay{
		root:     b.contextID,
		parent:   map[string]*string{},
		children: map[string]map[string]bool{},
		placed:   map[string]map[string]bool{},
		entered:  entered,
	}
	types := []string{
		contexts.ContextCreated.Type(), contexts.ContextMoved.Type(), contexts.ContextDeleted.Type(),
		items.ContextItemAdded.Type(), items.ContextItemRemoved.Type(), items.ItemDeleted.Type(),
	}
	for e, err := range b.service.history.Scan(ctx, messaging.ScanOptions{Types: types, After: reset}) {
		if err != nil {
			return fmt.Errorf("read the stream: %w", err)
		}
		switch e.Event.Type {
		case items.ContextItemAdded.Type(), items.ContextItemRemoved.Type():
			var ref items.ReferenceData
			if err := json.Unmarshal(e.Event.Data, &ref); err != nil {
				return fmt.Errorf("event %d: %w", e.Sequence, err)
			}
			if e.Event.Type == items.ContextItemAdded.Type() {
				r.add(ref.ContextID, ref.ItemID)
			} else {
				delete(r.placed[ref.ContextID], ref.ItemID)
			}
		case contexts.ContextDeleted.Type():
			r.deleteContext(e.Event.Subject)
		case items.ItemDeleted.Type():
			for _, placed := range r.placed {
				delete(placed, e.Event.Subject)
			}
		default:
			var c contexts.ContextData
			if err := json.Unmarshal(e.Event.Data, &c); err != nil {
				return fmt.Errorf("event %d: %w", e.Sequence, err)
			}
			r.place(e.Event.Subject, c.ParentID)
		}
	}
	return nil
}

type scopeReplay struct {
	root     string
	parent   map[string]*string
	children map[string]map[string]bool
	placed   map[string]map[string]bool
	entered  map[string]bool
}

func (r *scopeReplay) holds(id string) bool {
	for range len(r.parent) + 1 {
		if id == r.root {
			return true
		}
		p, ok := r.parent[id]
		if !ok || p == nil {
			return false
		}
		id = *p
	}
	return false
}

func (r *scopeReplay) place(id string, parent *string) {
	if old := r.parent[id]; old != nil {
		delete(r.children[*old], id)
	}
	r.parent[id] = parent
	if parent != nil {
		if r.children[*parent] == nil {
			r.children[*parent] = map[string]bool{}
		}
		r.children[*parent][id] = true
	}
	if !r.holds(id) {
		return
	}
	seen := map[string]bool{id: true}
	for queue := []string{id}; len(queue) > 0; queue = queue[1:] {
		c := queue[0]
		r.entered[c] = true
		for item := range r.placed[c] {
			r.entered[item] = true
		}
		for child := range r.children[c] {
			if !seen[child] {
				seen[child] = true
				queue = append(queue, child)
			}
		}
	}
}

func (r *scopeReplay) deleteContext(id string) {
	if p := r.parent[id]; p != nil {
		delete(r.children[*p], id)
	}
	for queue := []string{id}; len(queue) > 0; queue = queue[1:] {
		c := queue[0]
		queue = append(queue, slices.Collect(maps.Keys(r.children[c]))...)
		delete(r.parent, c)
		delete(r.children, c)
		delete(r.placed, c)
	}
}

func (r *scopeReplay) add(contextID, itemID string) {
	if r.placed[contextID] == nil {
		r.placed[contextID] = map[string]bool{}
	}
	r.placed[contextID][itemID] = true
	if r.holds(contextID) {
		r.entered[itemID] = true
	}
}

func eventData(typ string, data []byte) (jsontext.Value, error) {
	v := jsontext.Value(bytes.Clone(data))
	if !v.IsValid() {
		return nil, errors.New("its data is not JSON")
	}
	if typ != ChatTurnCommitted.Type() {
		return v, nil
	}
	return withoutMembers(v, "text", "truncated")
}

func withoutMembers(v jsontext.Value, names ...string) (jsontext.Value, error) {
	dec := jsontext.NewDecoder(bytes.NewReader(v))
	var out bytes.Buffer
	enc := jsontext.NewEncoder(&out)
	tok, err := dec.ReadToken()
	if err != nil {
		return nil, err
	}
	if tok.Kind() != '{' {
		return v, nil
	}
	if err := enc.WriteToken(tok); err != nil {
		return nil, err
	}
	for dec.PeekKind() != '}' {
		tok, err := dec.ReadToken()
		if err != nil {
			return nil, err
		}
		name := tok.String()
		if slices.Contains(names, name) {
			if err := dec.SkipValue(); err != nil {
				return nil, err
			}
			continue
		}
		value, err := dec.ReadValue()
		if err != nil {
			return nil, err
		}
		if err := enc.WriteToken(jsontext.String(name)); err != nil {
			return nil, err
		}
		if err := enc.WriteValue(value); err != nil {
			return nil, err
		}
	}
	if err := enc.WriteToken(jsontext.EndObject); err != nil {
		return nil, err
	}
	return jsontext.Value(bytes.TrimSpace(out.Bytes())), nil
}
