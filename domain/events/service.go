package events

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"

	"github.com/JaimeStill/capstone-mikoshi/cursor"
)

// Options is the relay's policy: Prefix, the namespace of the event types
// the MIKOSHI stream captures, and MaxReads, the most reads the service
// serves at once.
type Options struct {
	Prefix   string
	MaxReads int
}

// Event is one event a read yields: ID, its relay cursor, and Data, the
// event as a CloudEvents 1.0 JSON-format document.
type Event struct {
	ID   string
	Data []byte
}

// Service relays the MIKOSHI stream to its readers: it opens each read
// against the stream's [messaging.History] and holds one of its MaxReads
// slots for the read's life.
type Service struct {
	stream messaging.History
	prefix string
	slots  chan struct{}
}

// New returns the Service over stream, the MIKOSHI stream's history, under
// opts. It panics on a MaxReads below 1, a wiring defect the configuration's
// Finalize refuses first.
func New(stream messaging.History, opts Options) *Service {
	if opts.MaxReads < 1 {
		panic(fmt.Sprintf("events: MaxReads %d must be positive", opts.MaxReads))
	}
	return &Service{stream: stream, prefix: opts.Prefix + ".", slots: make(chan struct{}, opts.MaxReads)}
}

// Open opens a read of the events of types, every event when types is
// empty, after last, the cursor a reader resumes from, or from the
// stream's oldest event when last is empty. A type that breaks
// messaging.CheckType fails with an error wrapping [ErrValidation]; a read
// past the service's MaxReads with [ErrBusy]; a stream History.Info cannot
// describe with [ErrNotReady]; and a last that is not a relay cursor, was
// taken in a MIKOSHI stream since recreated, or names a sequence past the
// stream's last, with [ErrUnknownCursor]. A cursor's BUNREI_JOBS half,
// 0:0 or a well-formed position, is carried through unchanged into every
// cursor the read yields. A type outside the stream's prefix is no
// MIKOSHI event's, so a read of such types alone yields nothing. The
// caller closes the [Read] it is given.
func (s *Service) Open(ctx context.Context, types []string, last string) (*Read, error) {
	var own []string
	for _, t := range types {
		if err := messaging.CheckType(t); err != nil {
			return nil, fmt.Errorf("%w: type %q: %w", ErrValidation, t, err)
		}
		if strings.HasPrefix(t, s.prefix) {
			own = append(own, t)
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
	read, err := s.open(ctx, len(types) == 0 || len(own) > 0, own, last, from)
	if err != nil {
		<-s.slots
		return nil, err
	}
	return read, nil
}

func (s *Service) open(ctx context.Context, follow bool, types []string, last string, from position) (*Read, error) {
	info, err := s.stream.Info(ctx)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrNotReady, err)
	}
	if last != "" {
		if !from.mikoshi.Of(info.Created) {
			return nil, fmt.Errorf("%w: %q was taken in a MIKOSHI stream since recreated", ErrUnknownCursor, last)
		}
		if from.mikoshi.Sequence > info.LastSequence {
			return nil, fmt.Errorf("%w: %q is past the MIKOSHI stream's last sequence, %d", ErrUnknownCursor, last, info.LastSequence)
		}
	}
	return &Read{
		stream: s.stream,
		follow: follow,
		opts:   messaging.StreamFollowOptions{Types: types, After: from.mikoshi.Sequence, Created: info.Created},
		bunrei: from.bunrei,
		slots:  s.slots,
	}, nil
}

// Read is one open read of the relay, which holds one of the service's
// slots until it is closed.
type Read struct {
	stream messaging.History
	follow bool
	opts   messaging.StreamFollowOptions
	bunrei cursor.Position
	slots  chan struct{}
	once   sync.Once
}

// Run follows the stream from the read's cursor and hands each event to
// send, in stream order, the stored ones first and then each as it is
// stored, until ctx ends, send fails, or the stream is replaced. It
// returns nil once ctx ends, and nil once the stream is deleted or
// recreated under it, without handing send anything more; otherwise the
// error that ended it.
func (r *Read) Run(ctx context.Context, send func(Event) error) error {
	if !r.follow {
		<-ctx.Done()
		return nil
	}
	for entry, err := range r.stream.FollowStream(ctx, r.opts) {
		if errors.Is(err, messaging.ErrStreamReplaced) {
			return nil
		}
		if err != nil {
			return err
		}
		data, err := event.EncodeJSON(entry.Event)
		if err != nil {
			return fmt.Errorf("events: encode the event at %d: %w", entry.Sequence, err)
		}
		at := position{mikoshi: cursor.Position{Created: r.opts.Created, Sequence: entry.Sequence}, bunrei: r.bunrei}
		if err := send(Event{ID: at.String(), Data: data}); err != nil {
			return err
		}
	}
	return nil
}

// Close releases the read's slot. A second Close does nothing.
func (r *Read) Close() {
	r.once.Do(func() { <-r.slots })
}
