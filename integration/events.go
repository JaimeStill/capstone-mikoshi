package integration

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
	"uuid"

	natsgo "github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/nats"
	"github.com/standards-lab/go-messaging/outbox"
	msgpg "github.com/standards-lab/go-messaging/postgres"
	"github.com/standards-lab/sqlate"
)

const (
	// EventStream is the JetStream stream every service process owns and
	// publishes Mikoshi's events to.
	EventStream = "MIKOSHI"
	// EventPrefix is the namespace of Mikoshi's event types, the subjects
	// [EventStream] captures under.
	EventPrefix = "mikoshi"
)

// RelayEnv names the environment variable that, when set to anything, runs
// the relay measurement: it opens 1, 16, 64, and 128 concurrent reads of
// GET /api/events from the end, each level against its own service
// process, publishes events onto [EventStream] through [Broker], and logs
// the latency from each publish to each read's receipt, as p50, p95, and
// p99, and the reads refused. The service processes take the events
// block's max_reads from the configuration, or from
// MIKOSHI_EVENTS_MAX_READS in the suite's environment, which they inherit.
// The measurement skips when it is unset; the integration task leaves it
// unset.
const RelayEnv = "MIKOSHI_INTEGRATION_RELAY"

// Recorder returns a recorder over go-messaging's Postgres outbox that
// stamps what the service's runtime stamps: the source mikoshi and the
// layer extension mikoshi. A domain service a test builds over it writes
// its events to the outbox of the database it runs over.
func Recorder(t testing.TB) *event.Recorder[*sqlate.Tx] {
	t.Helper()
	ob, err := outbox.New(msgpg.Outbox())
	if err != nil {
		t.Fatalf("outbox: %v", err)
	}
	return event.NewRecorder(ob.Sink(), "mikoshi", event.Options{Extensions: map[string]string{"layer": "mikoshi"}})
}

// Broker returns a started go-messaging NATS broker on the server
// [NATSEnv] names, bound to [EventStream] as a consumer, never its owner,
// so it writes nothing to the stream and its Start fails when the stream
// is missing or does not capture [EventPrefix]. The stream must exist: the
// service, its owner, creates it as it starts. The broker is shut down
// when the test ends.
func Broker(t testing.TB) *nats.Broker {
	t.Helper()
	cfg := nats.Config{URL: natsURL(t), Name: "integration-harness", Stream: EventStream, Prefix: EventPrefix}
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("broker config: %v", err)
	}
	b, err := nats.New(cfg)
	if err != nil {
		t.Fatalf("broker: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
	defer cancel()
	if err := b.Start(ctx); err != nil {
		t.Fatalf("start the harness's broker on %s: %v", cfg.URL, err)
	}
	t.Cleanup(func() {
		sctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
		defer cancel()
		_ = b.Shutdown(sctx)
	})
	return b
}

// Stream is a durable consumer of [EventStream], held by the harness, and
// the events it has received in their order.
type Stream struct {
	mu  sync.Mutex
	got []event.Event
}

// Subscribe binds [EventStream] as a consumer through [Broker] and returns
// once its durable consumer is created, so it receives every event of the
// given types the stream captures from then on, and none before. The
// durable is named for the test and the moment, so no two tests share
// one. A service must have started, so the stream exists. The consumer
// stops when the test ends, before the broker shuts down.
func Subscribe(t testing.TB, types ...string) *Stream {
	t.Helper()
	b := Broker(t)
	sub := messaging.Subscription{Name: durableName(t), Types: types, Start: messaging.StartNew}
	src, err := b.Subscribe(sub, func(_ context.Context, err error) { t.Logf("the harness's subscriber survived: %v", err) })
	if err != nil {
		t.Fatalf("subscribe %s: %v", sub.Name, err)
	}

	s := &Stream{}
	ctx, stop := context.WithCancel(context.Background())
	var rerr error
	done := make(chan struct{})
	go func() {
		defer close(done)
		rerr = src.Receive(ctx, func(_ context.Context, e event.Event) error {
			s.mu.Lock()
			s.got = append(s.got, e)
			s.mu.Unlock()
			return nil
		})
	}()
	t.Cleanup(func() {
		stop()
		<-done
		if rerr != nil {
			t.Errorf("the harness's subscriber: %v", rerr)
		}
	})
	processtest.WaitFor(t, "the harness's subscriber ready", func() bool {
		select {
		case <-done:
			t.Fatalf("the harness's subscriber ended before it was ready: %v", rerr)
		default:
		}
		return src.Ready()
	})
	return s
}

func durableName(t testing.TB) string {
	name := strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
			return r
		}
		return '_'
	}, t.Name())
	return fmt.Sprintf("it_%s_%d", name, time.Now().UnixNano())
}

// Received is the events received so far, in their order.
func (s *Stream) Received() []event.Event {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]event.Event(nil), s.got...)
}

// Await waits until the stream has received an event whose subject is
// subject, and returns every event received by then, failing the test if
// none arrives within the failsafe. The relay publishes in commit order,
// so an event committed before the awaited one has arrived by then.
func (s *Stream) Await(t testing.TB, subject string) []event.Event {
	t.Helper()
	var got []event.Event
	processtest.WaitFor(t, "the event about "+subject, func() bool {
		got = s.Received()
		for _, e := range got {
			if e.Subject == subject {
				return true
			}
		}
		return false
	})
	return got
}

// AwaitType waits until the stream has received an event of type typ
// whose subject is subject, and returns the first such event, failing the
// test if none arrives within the failsafe.
func (s *Stream) AwaitType(t testing.TB, typ, subject string) event.Event {
	t.Helper()
	var got event.Event
	processtest.WaitFor(t, typ+" about "+subject, func() bool {
		for _, e := range s.Received() {
			if e.Type == typ && e.Subject == subject {
				got = e
				return true
			}
		}
		return false
	})
	return got
}

// Redeliver appends e to [EventStream] a second time, unchanged, under a
// fresh Nats-Msg-Id, so the stream's deduplication keeps it and every
// durable consumer receives the event again, as a redelivery hands it. It
// connects to the server [NATSEnv] names for the one publish.
func Redeliver(t testing.TB, e event.Event) {
	t.Helper()
	republish(t, e.Type, e)
}

func republish(t testing.TB, subject string, e event.Event) uint64 {
	t.Helper()
	h, body, err := messaging.Encode(e)
	if err != nil {
		t.Fatalf("encode %s: %v", e.ID, err)
	}
	nc, err := natsgo.Connect(natsURL(t), natsgo.Name("integration-harness"))
	if err != nil {
		t.Fatalf("connect to %s: %v", natsURL(t), err)
	}
	defer nc.Close()
	js, err := jetstream.New(nc)
	if err != nil {
		t.Fatal(err)
	}
	msg := &natsgo.Msg{Subject: subject, Header: natsgo.Header(h), Data: body}
	msg.Header.Set(jetstream.MsgIDHeader, "redelivery-"+uuid.NewV7().String())
	ctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
	defer cancel()
	ack, err := js.PublishMsg(ctx, msg)
	if err != nil {
		t.Fatalf("redeliver %s: %v", e.ID, err)
	}
	return ack.Sequence
}

// RecreateEventStream deletes [EventStream] and creates it again under the
// configuration it had, as an operator's reset of the stream would, so it
// keeps no event and reports a new creation time. It connects to the
// server [NATSEnv] names for the one reset; the stream must exist.
func RecreateEventStream(t testing.TB) {
	t.Helper()
	recreate(t, EventStream)
}

// RecreateJobStream deletes [JobStream] and creates it again under the
// configuration it had, as an operator's reset of Bunrei's job stream
// would, so it keeps no event and reports a new creation time. It
// connects to the server [NATSEnv] names for the one reset; the stream
// must exist, as a [FakeBunrei] creates it.
func RecreateJobStream(t testing.TB) {
	t.Helper()
	recreate(t, JobStream)
}

func recreate(t testing.TB, stream string) {
	t.Helper()
	nc, err := natsgo.Connect(natsURL(t), natsgo.Name("integration-harness"))
	if err != nil {
		t.Fatalf("connect to %s: %v", natsURL(t), err)
	}
	defer nc.Close()
	js, err := jetstream.New(nc)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
	defer cancel()
	s, err := js.Stream(ctx, stream)
	if err != nil {
		t.Fatalf("find %s: %v", stream, err)
	}
	info, err := s.Info(ctx)
	if err != nil {
		t.Fatalf("describe %s: %v", stream, err)
	}
	if err := js.DeleteStream(ctx, stream); err != nil {
		t.Fatalf("delete %s: %v", stream, err)
	}
	if _, err := js.CreateStream(ctx, info.Config); err != nil {
		t.Fatalf("create %s again: %v", stream, err)
	}
}
