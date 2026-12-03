package events

import (
	"context"
	"fmt"
	"strings"
	"uuid"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"

	"github.com/JaimeStill/capstone-mikoshi/cursor"
	"github.com/JaimeStill/capstone-mikoshi/data"
)

// StartEnd is the [Request] Start that begins a read after each stream's
// last event as the read opens.
const StartEnd = "end"

// Options is the relay's policy: Prefix, the namespace of the event types
// the MIKOSHI stream captures; MaxReads, the most reads the service serves
// at once; Jobs, Bunrei's job stream, whose events of Mikoshi's jobs each
// read merges with MIKOSHI's, nil when ingest is off; and Items, where a
// read limited to an item finds the item's content.
type Options struct {
	Prefix   string
	MaxReads int
	Jobs     *Jobs
	Items    Items
}

// Items finds an item's content for a read limited to the item: Content
// returns the SHA-256 of the content the item id names holds, and false
// when no item has that id.
type Items interface {
	Content(ctx context.Context, id string) (sha256 string, found bool, err error)
}

// Request is what a read asks for: Types, the event types it is limited
// to, every type when empty; Item, the id of the item it is limited to,
// none when empty; Start, where it starts without a cursor, [StartEnd] or
// empty for each stream's oldest event; and Last, the cursor it resumes
// after, which overrides Start.
type Request struct {
	Types []string
	Item  string
	Start string
	Last  string
}

// Event is one event a read yields: ID, its relay cursor, and Data, the
// event as a CloudEvents 1.0 JSON-format document.
type Event struct {
	ID   string
	Data []byte
}

// Service relays the MIKOSHI stream, merged with the events of Mikoshi's
// jobs in Bunrei's job stream, to its readers: it opens each read against
// each stream's [messaging.History] and holds one of its MaxReads slots
// for the read's life.
type Service struct {
	stream messaging.History
	store  *store
	items  Items
	prefix string
	jobs   *Jobs
	slots  chan struct{}
}

// New returns the Service over db, where it finds Mikoshi's jobs, and
// stream, the MIKOSHI stream's history, under opts, registering its
// statements with db. It panics on a MaxReads below 1, a wiring defect the
// configuration's Finalize refuses first, and on a nil Items.
func New(db *data.Database, stream messaging.History, opts Options) *Service {
	if opts.MaxReads < 1 {
		panic(fmt.Sprintf("events: MaxReads %d must be positive", opts.MaxReads))
	}
	if opts.Items == nil {
		panic("events: Items must not be nil")
	}
	return &Service{
		stream: stream,
		store:  newStore(db),
		items:  opts.Items,
		prefix: opts.Prefix + ".",
		jobs:   opts.Jobs,
		slots:  make(chan struct{}, opts.MaxReads),
	}
}

// Open opens the read req asks for: the events of req.Types, every event
// when it is empty, after req.Last, the cursor a reader resumes from, or,
// when req.Last is empty, from each stream's oldest event, or after each
// stream's last event as the read opens when req.Start is [StartEnd]. A
// read limited to req.Item carries only the events whose subject is the
// item's id or its content's SHA-256, and the events of Mikoshi's jobs
// over that content. A type that breaks messaging.CheckType, a Start other
// than [StartEnd], and an Item that is not a UUID fail with an error
// wrapping [ErrValidation]; an Item no item has with [ErrItemNotFound]; a
// read past the service's MaxReads with [ErrBusy]; a stream History.Info
// cannot describe with [ErrNotReady]; and a Last that is not a relay
// cursor, or whose half of a stream the service reads was taken in a
// stream since recreated or names a sequence past the stream's last, with
// [ErrUnknownCursor]. A type in the MIKOSHI prefix names MIKOSHI's events,
// one in the Jobs prefix Bunrei's, and any other none, so a read of such
// types alone yields nothing. A read follows the job stream when ingest is
// on and its types are empty or name one of Bunrei's. With ingest on, a
// read checks the cursor's BUNREI_JOBS half against the job stream whether
// it follows it or not, and one that does not carries the half through
// into every cursor it yields, a 0:0 half as the stream's creation time
// and sequence 0, or its last sequence under [StartEnd]. With ingest off,
// every cursor a read yields has a BUNREI_JOBS half of 0:0. The caller
// closes the [Read] it is given.
func (s *Service) Open(ctx context.Context, req Request) (*Read, error) {
	var own, theirs []string
	for _, t := range req.Types {
		if err := messaging.CheckType(t); err != nil {
			return nil, fmt.Errorf("%w: type %q: %w", ErrValidation, t, err)
		}
		switch {
		case strings.HasPrefix(t, s.prefix):
			own = append(own, t)
		case s.jobs != nil && strings.HasPrefix(t, s.jobs.Prefix+"."):
			theirs = append(theirs, t)
		}
	}
	if req.Start != "" && req.Start != StartEnd {
		return nil, fmt.Errorf("%w: start %q is not %q", ErrValidation, req.Start, StartEnd)
	}
	var from position
	if req.Last != "" {
		var err error
		if from, err = parsePosition(req.Last); err != nil {
			return nil, err
		}
	}
	var item *subject
	if req.Item != "" {
		var err error
		if item, err = s.subject(ctx, req.Item); err != nil {
			return nil, err
		}
	}
	select {
	case s.slots <- struct{}{}:
	default:
		return nil, ErrBusy
	}
	p := plan{
		mikoshi: len(req.Types) == 0 || len(own) > 0,
		jobs:    s.jobs != nil && (len(req.Types) == 0 || len(theirs) > 0),
		end:     req.Start == StartEnd && req.Last == "",
		item:    item,
		own:     own,
		theirs:  theirs,
	}
	read, err := s.open(ctx, p, req.Last, from)
	if err != nil {
		<-s.slots
		return nil, err
	}
	return read, nil
}

type subject struct {
	id, content string
}

func (s subject) keep(_ context.Context, e event.Event) (bool, error) {
	return e.Subject == s.id || e.Subject == s.content, nil
}

func (s *Service) subject(ctx context.Context, item string) (*subject, error) {
	id, err := uuid.Parse(item)
	if err != nil {
		return nil, fmt.Errorf("%w: item %q must be a UUID", ErrValidation, item)
	}
	content, found, err := s.items.Content(ctx, id.String())
	if err != nil {
		return nil, fmt.Errorf("events: find item %s: %w", id, err)
	}
	if !found {
		return nil, fmt.Errorf("%w: %s", ErrItemNotFound, id)
	}
	return &subject{id: id.String(), content: content}, nil
}

type plan struct {
	mikoshi, jobs, end bool
	item               *subject
	own, theirs        []string
}

func (s *Service) open(ctx context.Context, p plan, last string, from position) (*Read, error) {
	info, err := s.stream.Info(ctx)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrNotReady, err)
	}
	if last != "" {
		if err := within(from.mikoshi, info, "MIKOSHI", last); err != nil {
			return nil, err
		}
	}
	if p.end {
		from.mikoshi.Sequence = info.LastSequence
	}
	r := &Read{
		at:    position{mikoshi: cursor.Position{Created: info.Created, Sequence: from.mikoshi.Sequence}},
		slots: s.slots,
	}
	if p.mikoshi {
		r.mikoshi = &lane{stream: s.stream, types: p.own, after: from.mikoshi.Sequence, last: info.LastSequence, created: info.Created}
		if p.item != nil {
			r.mikoshi.keep = p.item.keep
		}
	}
	if s.jobs == nil {
		return r, nil
	}
	jobs, err := s.jobs.Stream.Info(ctx)
	if err != nil {
		return nil, fmt.Errorf("%w: BUNREI_JOBS: %w", ErrNotReady, err)
	}
	if !from.bunrei.Created.IsZero() {
		if err := within(from.bunrei, jobs, "BUNREI_JOBS", last); err != nil {
			return nil, err
		}
	}
	if p.end {
		from.bunrei.Sequence = jobs.LastSequence
	}
	r.at.bunrei = cursor.Position{Created: jobs.Created, Sequence: from.bunrei.Sequence}
	if !p.jobs {
		return r, nil
	}
	r.jobs = &lane{stream: s.jobs.Stream, after: from.bunrei.Sequence, last: jobs.LastSequence, created: jobs.Created}
	m := &matcher{store: s.store, profile: s.jobs.Profile, types: p.theirs, jobs: map[string]bool{}}
	if p.item != nil {
		m.content = p.item.content
	}
	r.jobs.keep = m.keep
	return r, nil
}

func within(p cursor.Position, info messaging.StreamInfo, stream, last string) error {
	if !p.Of(info.Created) {
		return fmt.Errorf("%w: %q was taken in a %s stream since recreated", ErrUnknownCursor, last, stream)
	}
	if p.Sequence > info.LastSequence {
		return fmt.Errorf("%w: %q is past the %s stream's last sequence, %d", ErrUnknownCursor, last, stream, info.LastSequence)
	}
	return nil
}
