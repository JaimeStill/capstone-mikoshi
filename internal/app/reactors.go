package app

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/graph"
	"github.com/standards-lab/go-core/reactor"
	"github.com/standards-lab/go-database/sweep"
	"github.com/standards-lab/go-messaging"
	msgpg "github.com/standards-lab/go-messaging/postgres"

	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/internal/config"
)

const (
	reclaimExpiredUploads = "expired_uploads"
	reclaimPendingBlobs   = "pending_blobs"
	reclaimOrphanBlobs    = "orphan_blobs"
	reclaimOutbox         = "outbox_messages"
	reclaimInbox          = "inbox_messages"
	reclaimSessions       = "sessions"
)

const layer = "mikoshi"

const (
	ingestConsumer   = "ingest"
	retryConsumer    = "ingest-retry"
	ingestAckWait    = 10 * time.Minute
	ingestRetryDelay = 30 * time.Second
	exhaustedSuffix  = ".exhausted"
)

func defineReactors(g *graph.Graph, n *Nodes) {
	n.Reactors = g.Group("reactors")
	n.Sweeper = g.Define("sweeper", n.newSweeper, graph.In(n.Reactors), graph.After(n.Schema))
	n.Runtime = g.Define("runtime", n.newRuntime)
	n.Relay = g.Define("relay", n.newRelay, graph.In(n.Reactors), graph.After(n.Schema))
	n.IngestSubmitter = g.Define("ingest submitter", n.newIngestSubmitter, graph.In(n.Reactors), graph.After(n.Schema))
	n.FollowRuntime = g.Define("follow runtime", n.newFollowRuntime)
	n.IngestFollowers = g.Define("ingest followers", n.newIngestFollowers, graph.In(n.Reactors), graph.After(n.Schema))
	n.IngestExhauster = g.Define("ingest exhauster", n.newIngestExhauster, graph.In(n.Reactors), graph.After(n.Schema))
}

func (n *Nodes) newSweeper(s *graph.Scope) (*sweep.Sweeper, error) {
	cfg := s.Use(n.Config)
	db := s.Use(n.SQL).DB
	policy := func(p config.SweepPolicy) sweep.Policy {
		return sweep.Policy{Interval: p.Interval.Duration(), Budget: *p.Budget}
	}
	outbox, err := msgpg.OutboxRetention(db, cfg.Sweep.OutboxMessages.Age.Duration())
	if err != nil {
		return nil, err
	}
	inbox, err := msgpg.InboxRetention(db, cfg.Sweep.InboxMessages.Age.Duration())
	if err != nil {
		return nil, err
	}
	regs := []sweep.Registration{
		{
			Name:      reclaimExpiredUploads,
			Reclaimer: s.Use(n.Uploads).Reclaimer(),
			Policy:    policy(cfg.Sweep.ExpiredUploads),
		},
		{
			Name:      reclaimPendingBlobs,
			Reclaimer: s.Use(n.Items).PendingReclaimer(cfg.Sweep.PendingBlobs.StaleAge.Duration()),
			Policy:    policy(cfg.Sweep.PendingBlobs.SweepPolicy),
		},
		{
			Name:      reclaimOrphanBlobs,
			Reclaimer: s.Use(n.Items).OrphanReclaimer(cfg.Sweep.OrphanBlobs.StaleAge.Duration()),
			Policy:    policy(cfg.Sweep.OrphanBlobs.SweepPolicy),
		},
		{
			Name:      reclaimOutbox,
			Reclaimer: outbox,
			Policy:    policy(cfg.Sweep.OutboxMessages.SweepPolicy),
		},
		{
			Name:      reclaimInbox,
			Reclaimer: inbox,
			Policy:    policy(cfg.Sweep.InboxMessages.SweepPolicy),
		},
		{
			Name:      reclaimSessions,
			Reclaimer: s.Use(n.Chat).Reclaimer(cfg.Sweep.Sessions.Age.Duration()),
			Policy:    policy(cfg.Sweep.Sessions.SweepPolicy),
		},
	}
	return sweep.New(db, regs, cfg.ShutdownTimeout.Duration(), s.Use(n.Logger),
		sweep.Options{Gate: s.Use(n.Gate)})
}

func (n *Nodes) newRuntime(s *graph.Scope) (*messaging.Runtime, error) {
	cfg := s.Use(n.Config)
	return messaging.Setup{
		Config:   cfg.Messaging,
		Broker:   s.Use(n.Broker),
		Outbox:   msgpg.Outbox(),
		Inbox:    msgpg.Inbox(),
		Shutdown: cfg.ShutdownTimeout.Duration(),
		Logger:   s.Use(n.Logger),
		Recorder: event.Options{Extensions: map[string]string{"layer": layer}},
		Gate:     s.Use(n.Gate),
	}.Build()
}

func (n *Nodes) newRelay(s *graph.Scope) (*reactor.Reactor[event.Event], error) {
	return s.Use(n.Runtime).Relay(s.Use(n.SQL).DB), nil
}

func (n *Nodes) newIngestSubmitter(s *graph.Scope) (Members, error) {
	svc := s.Use(n.Ingest)
	if svc == nil {
		s.Use(n.Logger).Info("ingest is off: the bunrei block names no base_url")
		return Members{}, nil
	}
	sub := messaging.Subscription{
		Name:       ingestConsumer,
		Types:      []string{items.ItemCreated.Type()},
		AckWait:    ingestAckWait,
		RetryDelay: ingestRetryDelay,
	}
	submitter, err := s.Use(n.Runtime).Consume[ingest.Created](sub, svc.Submit)
	if err != nil {
		return nil, err
	}
	sub.Name, sub.Types = retryConsumer, []string{ingest.Retried.Type()}
	resubmitter, err := s.Use(n.Runtime).Consume[ingest.RetriedData](sub, svc.Resubmit)
	if err != nil {
		return nil, err
	}
	return Members{submitter, resubmitter}, nil
}

func (n *Nodes) newFollowRuntime(s *graph.Scope) (*messaging.Runtime, error) {
	cfg := s.Use(n.Config)
	return messaging.Setup{
		Config:   cfg.Messaging,
		Broker:   s.Use(n.Broker),
		Outbox:   msgpg.Outbox(),
		Inbox:    msgpg.Inbox(),
		Shutdown: cfg.ShutdownTimeout.Duration(),
		Logger:   s.Use(n.Logger),
	}.Build()
}

func (n *Nodes) newIngestFollowers(s *graph.Scope) (Members, error) {
	svc := s.Use(n.Ingest)
	if svc == nil {
		return Members{}, nil
	}
	s.Use(n.Relay)
	cfg := s.Use(n.Config).Ingest
	w := followWorker(cfg)
	rt, queue := s.Use(n.FollowRuntime), s.Use(n.IngestQueue)
	followers := make(Members, *cfg.Followers)
	for i := range followers {
		r, err := rt.Work[ingest.Follow](queue, w, svc.Follow)
		if err != nil {
			return nil, err
		}
		followers[i] = r
	}
	return followers, nil
}

func (n *Nodes) newIngestExhauster(s *graph.Scope) (Members, error) {
	svc := s.Use(n.Ingest)
	if svc == nil {
		return Members{}, nil
	}
	s.Use(n.Relay)
	w := followWorker(s.Use(n.Config).Ingest)
	w.Name, w.Subject, w.DeadLetter = ingest.Exhauster, w.DeadLetter, w.DeadLetter+exhaustedSuffix
	r, err := s.Use(n.FollowRuntime).Work[ingest.Follow](s.Use(n.IngestQueue), w, svc.Exhausted)
	if err != nil {
		return nil, err
	}
	return Members{r}, nil
}

func followWorker(cfg config.IngestConfig) messaging.Worker {
	w := messaging.Worker{
		Name:       ingest.Follower,
		MaxDeliver: *cfg.MaxDeliver,
		AckWait:    cfg.AckWait.Duration(),
		DeadLetter: cfg.NATSQueue.DeadLetter,
	}
	for _, d := range cfg.Backoff {
		w.Backoff = append(w.Backoff, d.Duration())
	}
	return w
}

// Members is the value of a node that runs a set of go-core reactors as
// one lifecycle participant, none when the feature it serves is off: Start
// starts every member, Shutdown drains them together and joins their
// errors, Ready reports whether every member is ready, and Err yields each
// member's failure, closing once every member's source has returned.
type Members []*reactor.Reactor[event.Event]

// Start starts every member and joins their errors.
func (m Members) Start(ctx context.Context) error {
	errs := make([]error, len(m))
	for i, r := range m {
		errs[i] = r.Start(ctx)
	}
	return errors.Join(errs...)
}

// Shutdown drains every member at once and joins their errors.
func (m Members) Shutdown(ctx context.Context) error {
	errs := make([]error, len(m))
	var wg sync.WaitGroup
	for i, r := range m {
		wg.Go(func() { errs[i] = r.Shutdown(ctx) })
	}
	wg.Wait()
	return errors.Join(errs...)
}

// Ready reports whether every member is ready.
func (m Members) Ready() bool {
	for _, r := range m {
		if !r.Ready() {
			return false
		}
	}
	return true
}

// Err yields each member's failure, and closes once every member's source
// has returned.
func (m Members) Err() <-chan error {
	out := make(chan error, len(m))
	var wg sync.WaitGroup
	for _, r := range m {
		wg.Go(func() {
			for err := range r.Err() {
				out <- err
			}
		})
	}
	go func() {
		wg.Wait()
		close(out)
	}()
	return out
}
