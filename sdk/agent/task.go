package agent

import (
	"context"
	"errors"
	"fmt"
	"sync"

	"github.com/standards-lab/go-ai/protocol"
)

// ErrTaskLimit is the error Start returns, wrapped, when the answer already runs its Loop's
// MaxTasks tasks; a tool that returns it refuses its call with an error output.
var ErrTaskLimit = errors.New("agent: the answer runs its most tasks")

type tasksKey struct{}

// Start starts work as a background task of the answer whose tool call's Run ctx is ctx, and
// returns at once, so the call's output can answer before the work ends. Work runs on its own
// goroutine with a ctx that carries the starting call's id, which CallID returns, and ends when
// the answer ends, and it returns the items the loop delivers ahead of its next model call. Work
// must return once its ctx ends. Start returns an error matching ErrTaskLimit when the answer
// runs its Loop's MaxTasks tasks, and an error when ctx is no Loop tool's Run ctx; it panics when
// work is nil.
func Start(ctx context.Context, work func(ctx context.Context) []protocol.Item) error {
	if work == nil {
		panic("agent: Start requires work")
	}
	g, ok := ctx.Value(tasksKey{}).(*tasks)
	if !ok {
		return errors.New("agent: Start's ctx is no Loop tool's Run ctx")
	}
	return g.start(CallID(ctx), work)
}

type tasks struct {
	ctx    context.Context
	cancel context.CancelFunc
	max    int
	onEnd  func(string, []protocol.Item)
	signal chan struct{}
	wg     sync.WaitGroup

	mu      sync.Mutex
	running int
	ended   int
	items   []protocol.Item
}

func (l Loop) tasks(ctx context.Context) (context.Context, *tasks) {
	ctx, cancel := context.WithCancel(ctx)
	g := &tasks{ctx: ctx, cancel: cancel, max: l.MaxTasks, onEnd: l.OnTaskEnd, signal: make(chan struct{}, 1)}
	return context.WithValue(ctx, tasksKey{}, g), g
}

func (g *tasks) start(callID string, work func(context.Context) []protocol.Item) error {
	g.mu.Lock()
	if g.max > 0 && g.running >= g.max {
		g.mu.Unlock()
		return fmt.Errorf("%w: %d running", ErrTaskLimit, g.max)
	}
	g.running++
	g.mu.Unlock()
	g.wg.Go(func() {
		items := work(context.WithValue(g.ctx, callKey{}, callID))
		g.mu.Lock()
		g.running--
		g.ended++
		g.items = append(g.items, items...)
		g.mu.Unlock()
		select {
		case g.signal <- struct{}{}:
		default:
		}
		if g.onEnd != nil {
			g.onEnd(callID, items)
		}
	})
	return nil
}

func (g *tasks) state() (running int, ready bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.running, g.ended > 0
}

func (g *tasks) take() []protocol.Item {
	g.mu.Lock()
	defer g.mu.Unlock()
	items := g.items
	g.items, g.ended = nil, 0
	return items
}

func (g *tasks) settle(ctx context.Context) ([]protocol.Item, error) {
	g.wg.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return g.take(), nil
}

func (g *tasks) stop() {
	g.cancel()
	g.wg.Wait()
}

func (l Loop) wait(ctx context.Context, g *tasks, call int) (bool, error) {
	running, ready := g.state()
	switch {
	case ready:
		return true, nil
	case running == 0:
		return false, nil
	case call >= l.MaxCalls:
		return false, fmt.Errorf("%w, %d, with %d tasks running", ErrMaxCalls, l.MaxCalls, running)
	}
	if l.OnWait != nil {
		l.OnWait(ctx, running)
	}
	for {
		select {
		case <-g.signal:
			if _, ready := g.state(); ready {
				return true, nil
			}
		case <-l.Wake:
			return true, nil
		case <-ctx.Done():
			return false, fmt.Errorf("agent: waiting on tasks: %w", ctx.Err())
		}
	}
}
