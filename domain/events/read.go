package events

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"
)

const (
	fromMikoshi = iota
	fromJobs
)

// Read is one open read of the relay, which holds one of the service's
// slots until it is closed.
type Read struct {
	mikoshi *lane
	jobs    *lane
	match   *matcher
	at      position
	slots   chan struct{}
	once    sync.Once
}

// Run follows the streams the read reads from its cursor and hands each
// event to send: each stream's events in stream order, the events each
// held when the read opened first and then each as it is stored. When
// both streams have an event ready, the one with the earlier time goes
// first, MIKOSHI's on a tie. Each event's ID carries both halves of the
// cursor as they stand after it. Run returns nil once ctx ends, and nil
// once either stream is deleted or recreated under it, without handing
// send anything more; otherwise the error that ended it.
func (r *Read) Run(ctx context.Context, send func(Event) error) error {
	if r.mikoshi == nil && r.jobs == nil {
		<-ctx.Done()
		return nil
	}
	ctx, cancel := context.WithCancel(ctx)
	var wg sync.WaitGroup
	defer wg.Wait()
	defer cancel()
	var m merge
	if r.mikoshi != nil {
		m.feeds[fromMikoshi] = make(chan item)
		wg.Go(func() { r.mikoshi.feed(ctx, m.feeds[fromMikoshi], nil) })
	}
	if r.jobs != nil {
		m.feeds[fromJobs] = make(chan item)
		wg.Go(func() { r.jobs.feed(ctx, m.feeds[fromJobs], r.match.keep) })
	}
	for {
		from, entry, err := m.next(ctx)
		if errors.Is(err, messaging.ErrStreamReplaced) {
			return nil
		}
		if err != nil {
			return err
		}
		if from < 0 {
			return nil
		}
		data, err := event.EncodeJSON(entry.Event)
		if err != nil {
			return fmt.Errorf("events: encode the event at %d: %w", entry.Sequence, err)
		}
		if from == fromMikoshi {
			r.at.mikoshi.Sequence = entry.Sequence
		} else {
			r.at.bunrei.Sequence = entry.Sequence
		}
		if err := send(Event{ID: r.at.String(), Data: data}); err != nil {
			return err
		}
	}
}

// Close releases the read's slot. A second Close does nothing.
func (r *Read) Close() {
	r.once.Do(func() { <-r.slots })
}

type lane struct {
	stream  messaging.History
	types   []string
	after   uint64
	last    uint64
	created time.Time
}

type item struct {
	entry messaging.Entry
	err   error
	live  bool
}

func (l *lane) feed(ctx context.Context, out chan<- item, keep func(context.Context, event.Event) (bool, error)) {
	defer close(out)
	put := func(it item) bool {
		select {
		case out <- it:
			return true
		case <-ctx.Done():
			return false
		}
	}
	pass := func(entry messaging.Entry, err error) bool {
		if err != nil {
			if ctx.Err() == nil {
				put(item{err: err})
			}
			return false
		}
		if keep != nil {
			ok, err := keep(ctx, entry.Event)
			if err != nil {
				if ctx.Err() == nil {
					put(item{err: err})
				}
				return false
			}
			if !ok {
				return true
			}
		}
		return put(item{entry: entry})
	}
	after := l.after
	if l.last > after {
		for entry, err := range l.stream.Scan(ctx, messaging.ScanOptions{Types: l.types, After: after, Before: l.last + 1}) {
			if !pass(entry, err) {
				return
			}
		}
		after = l.last
	}
	if !put(item{live: true}) {
		return
	}
	for entry, err := range l.stream.FollowStream(ctx, messaging.StreamFollowOptions{Types: l.types, After: after, Created: l.created}) {
		if !pass(entry, err) {
			return
		}
	}
}

type merge struct {
	feeds [2]chan item
	heads [2]*messaging.Entry
	live  [2]bool
}

func (m *merge) next(ctx context.Context) (int, messaging.Entry, error) {
	for {
		for i, feed := range m.feeds {
			for feed != nil && m.heads[i] == nil {
				var (
					it  item
					ok  bool
					got = true
				)
				if m.live[i] {
					select {
					case it, ok = <-feed:
					default:
						got = false
					}
				} else {
					select {
					case it, ok = <-feed:
					case <-ctx.Done():
						return -1, messaging.Entry{}, nil
					}
				}
				if !got {
					break
				}
				if done, err := m.take(i, it, ok); done || err != nil {
					return -1, messaging.Entry{}, err
				}
			}
		}
		if i := m.pick(); i >= 0 {
			entry := *m.heads[i]
			m.heads[i] = nil
			return i, entry, nil
		}
		var (
			it item
			ok bool
			i  int
		)
		select {
		case it, ok = <-m.feeds[fromMikoshi]:
			i = fromMikoshi
		case it, ok = <-m.feeds[fromJobs]:
			i = fromJobs
		case <-ctx.Done():
			return -1, messaging.Entry{}, nil
		}
		if done, err := m.take(i, it, ok); done || err != nil {
			return -1, messaging.Entry{}, err
		}
	}
}

func (m *merge) take(i int, it item, ok bool) (bool, error) {
	switch {
	case !ok:
		return true, nil
	case it.err != nil:
		return false, it.err
	case it.live:
		m.live[i] = true
	default:
		m.heads[i] = &it.entry
	}
	return false, nil
}

func (m *merge) pick() int {
	mikoshi, jobs := m.heads[fromMikoshi], m.heads[fromJobs]
	switch {
	case mikoshi != nil && jobs != nil:
		if jobs.Event.Time.Before(mikoshi.Event.Time) {
			return fromJobs
		}
		return fromMikoshi
	case mikoshi != nil:
		return fromMikoshi
	case jobs != nil:
		return fromJobs
	}
	return -1
}
