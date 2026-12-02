package events

import (
	"context"
	"fmt"
	"strings"

	"github.com/standards-lab/go-messaging"

	"github.com/JaimeStill/capstone-mikoshi/cursor"
	"github.com/JaimeStill/capstone-mikoshi/data"
)

// Options is the relay's policy: Prefix, the namespace of the event types
// the MIKOSHI stream captures; MaxReads, the most reads the service serves
// at once; and Jobs, Bunrei's job stream, whose events of Mikoshi's jobs
// each read merges with MIKOSHI's, nil when ingest is off.
type Options struct {
	Prefix   string
	MaxReads int
	Jobs     *Jobs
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
	prefix string
	jobs   *Jobs
	slots  chan struct{}
}

// New returns the Service over db, where it finds Mikoshi's jobs, and
// stream, the MIKOSHI stream's history, under opts, registering its
// statements with db. It panics on a MaxReads below 1, a wiring defect the
// configuration's Finalize refuses first.
func New(db *data.Database, stream messaging.History, opts Options) *Service {
	if opts.MaxReads < 1 {
		panic(fmt.Sprintf("events: MaxReads %d must be positive", opts.MaxReads))
	}
	return &Service{
		stream: stream,
		store:  newStore(db),
		prefix: opts.Prefix + ".",
		jobs:   opts.Jobs,
		slots:  make(chan struct{}, opts.MaxReads),
	}
}

// Open opens a read of the events of types, every event when types is
// empty, after last, the cursor a reader resumes from, or from each
// stream's oldest event when last is empty. A type that breaks
// messaging.CheckType fails with an error wrapping [ErrValidation]; a read
// past the service's MaxReads with [ErrBusy]; a stream History.Info
// cannot describe with [ErrNotReady]; and a last that is not a relay
// cursor, or whose half of a stream the service reads was taken in a
// stream since recreated or names a sequence past the stream's last, with
// [ErrUnknownCursor]. A type in the MIKOSHI prefix names MIKOSHI's events,
// one in the Jobs prefix Bunrei's, and any other none, so a read of such
// types alone yields nothing. A read follows the job stream when ingest is
// on and its types are empty or name one of Bunrei's. With ingest on, a
// read checks the cursor's BUNREI_JOBS half against the job stream whether
// it follows it or not, and one that does not carries the half through
// into every cursor it yields, a 0:0 half as the stream's creation time
// and sequence 0. With ingest off, every cursor a read yields has a
// BUNREI_JOBS half of 0:0. The caller closes the [Read] it is given.
func (s *Service) Open(ctx context.Context, types []string, last string) (*Read, error) {
	var own, theirs []string
	for _, t := range types {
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
	var from position
	if last != "" {
		var err error
		if from, err = parsePosition(last); err != nil {
			return nil, err
		}
	}
	select {
	case s.slots <- struct{}{}:
	default:
		return nil, ErrBusy
	}
	p := plan{
		mikoshi: len(types) == 0 || len(own) > 0,
		jobs:    s.jobs != nil && (len(types) == 0 || len(theirs) > 0),
		own:     own,
		theirs:  theirs,
	}
	read, err := s.open(ctx, p, last, from)
	if err != nil {
		<-s.slots
		return nil, err
	}
	return read, nil
}

type plan struct {
	mikoshi, jobs bool
	own, theirs   []string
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
	r := &Read{
		at:    position{mikoshi: cursor.Position{Created: info.Created, Sequence: from.mikoshi.Sequence}},
		slots: s.slots,
	}
	if p.mikoshi {
		r.mikoshi = &lane{stream: s.stream, types: p.own, after: from.mikoshi.Sequence, last: info.LastSequence, created: info.Created}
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
	r.at.bunrei = cursor.Position{Created: jobs.Created, Sequence: from.bunrei.Sequence}
	if !p.jobs {
		return r, nil
	}
	r.jobs = &lane{stream: s.jobs.Stream, after: from.bunrei.Sequence, last: jobs.LastSequence, created: jobs.Created}
	r.match = &matcher{store: s.store, profile: s.jobs.Profile, types: p.theirs, jobs: map[string]bool{}}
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
