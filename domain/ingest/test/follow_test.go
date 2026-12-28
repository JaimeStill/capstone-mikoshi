package ingest_test

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/inbox"
	"github.com/standards-lab/go-messaging/memory"
	"github.com/standards-lab/go-messaging/outbox"
	msgpg "github.com/standards-lab/go-messaging/postgres"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
)

const (
	begin  = sqltest.OpBegin
	q      = sqltest.OpQuery
	x      = sqltest.OpExec
	commit = sqltest.OpCommit

	profile = "standard@v1"
	job     = "0190a5d1-7a2b-7c3d-8e4f-0000000000aa"
)

var sha = strings.Repeat("a", 64)

var follow = ingest.Follow{SHA256: sha, Profile: profile, Job: job}

type fixture struct {
	service *ingest.Service
	rec     *sqltest.Recorder
	jobs    *memory.Broker
}

func newFixture(t *testing.T, jobs *memory.Broker, responses ...sqltest.Response) fixture {
	t.Helper()
	pool, rec := sqltest.Open(t, responses...)
	db := data.New(sqlate.Wrap(pool, sqltest.ReturningDialect{}), query.MustCatalog(query.Patterns()))
	ob, err := outbox.New(msgpg.Outbox())
	if err != nil {
		t.Fatal(err)
	}
	events := outboxtest.Stamped(ob.Sink())
	in, err := inbox.New(msgpg.Inbox())
	if err != nil {
		t.Fatal(err)
	}
	svc := ingest.New(db, ingest.Dependencies{
		Items:      items.New(db, nil, nil, events, profile),
		Profile:    profile,
		Jobs:       jobs,
		JobsPrefix: "bunrei.job",
		Source:     outboxtest.Source,
		Inbox:      in,
		Events:     events,
	})
	return fixture{service: svc, rec: rec, jobs: jobs}
}

func created(t *testing.T, jobs *memory.Broker) time.Time {
	t.Helper()
	info, err := jobs.Info(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return info.Created
}

func held() sqltest.Response {
	return sqltest.Response{Columns: []string{"sha256", "size", "status"}, Rows: [][]driver.Value{{sha, int64(2), "available"}}}
}

func running(cursor int64, followCreated driver.Value) sqltest.Response {
	return sqltest.Response{
		Columns: []string{"sha256", "profile", "state", "job_id", "error", "follow_cursor", "follow_created", "space", "chunker", "duration"},
		Rows:    [][]driver.Value{{sha, profile, "running", job, nil, cursor, followCreated, int64(1), int64(1), nil}},
	}
}

func affected(n int64) sqltest.Response { return sqltest.Response{Affected: n} }

func start(ctx context.Context, f fixture) <-chan error {
	done := make(chan error, 1)
	go func() { done <- f.service.Follow(ctx, follow) }()
	return done
}

func ended(t *testing.T, done <-chan error) error {
	t.Helper()
	var err error
	processtest.WaitFor(t, "the follow to end", func() bool {
		select {
		case err = <-done:
			return true
		default:
			return false
		}
	})
	return err
}

func committed(t *testing.T, rec *sqltest.Recorder) {
	t.Helper()
	processtest.WaitFor(t, "the follow's first transaction to commit", func() bool {
		for _, c := range rec.Calls() {
			if c.Op == commit {
				return true
			}
		}
		return false
	})
}

func recordedStream(rec *sqltest.Recorder) []time.Time {
	var got []time.Time
	for _, c := range rec.Calls() {
		if c.Op != x || !strings.Contains(c.SQL, "follow_created =") {
			continue
		}
		for _, a := range c.Args {
			if at, ok := a.(time.Time); ok {
				got = append(got, at)
			}
		}
	}
	return got
}

func replaced(t *testing.T, err error) {
	t.Helper()
	if !errors.Is(err, messaging.ErrStreamReplaced) || !event.IsPermanent(err) {
		t.Fatalf("follow = %v, want a permanent error wrapping ErrStreamReplaced", err)
	}
	if !strings.Contains(err.Error(), "job stream created at") || !strings.Contains(err.Error(), "deleted or recreated") {
		t.Errorf("follow = %q, want it to name the recreated job stream", err)
	}
}

func TestFollow_TheFirstFollowRecordsTheJobStreamsCreationTime(t *testing.T) {
	f := newFixture(t, memory.New(), held(), running(0, nil), affected(1))
	want := created(t, f.jobs).Truncate(time.Microsecond)
	ctx, cancel := context.WithCancel(t.Context())
	done := start(ctx, f)
	committed(t, f.rec)
	cancel()
	if err := ended(t, done); !errors.Is(err, context.Canceled) {
		t.Fatalf("follow = %v, want context.Canceled", err)
	}
	got := recordedStream(f.rec)
	if len(got) != 1 || !got[0].Equal(want) || got[0].Location() != time.UTC {
		t.Errorf("recorded creation times = %v, want [%v] in UTC", got, want)
	}
}

func TestFollow_AJobStreamRecreatedMidFollowEndsItPermanently(t *testing.T) {
	f := newFixture(t, memory.New(), held(), running(0, nil), affected(1))
	done := start(t.Context(), f)
	committed(t, f.rec)
	f.jobs.Recreate()
	replaced(t, ended(t, done))
}

func TestFollow_AFollowResumedOnARecreatedJobStreamEndsAtStart(t *testing.T) {
	jobs := memory.New()
	stored := created(t, jobs).Truncate(time.Microsecond)
	jobs.Recreate()
	f := newFixture(t, jobs, held(), running(7, stored))
	replaced(t, ended(t, start(t.Context(), f)))
	if got := recordedStream(f.rec); len(got) != 0 {
		t.Errorf("recorded creation times = %v, want none over a stored one", got)
	}
}

func TestFollow_AFollowResumedOnItsJobStreamReadsOn(t *testing.T) {
	jobs := memory.New()
	f := newFixture(t, jobs, held(), running(7, created(t, jobs).Truncate(time.Microsecond)))
	ctx, cancel := context.WithCancel(t.Context())
	done := start(ctx, f)
	committed(t, f.rec)
	cancel()
	if err := ended(t, done); !errors.Is(err, context.Canceled) {
		t.Fatalf("follow = %v, want context.Canceled", err)
	}
}

func TestExhausted_AFollowEndedByARecreatedJobStreamFailsItsIngestWithTheError(t *testing.T) {
	jobs := memory.New()
	stored := created(t, jobs).Truncate(time.Microsecond)
	jobs.Recreate()
	followed := newFixture(t, jobs, held(), running(7, stored))
	cause := ended(t, start(t.Context(), followed))
	replaced(t, cause)

	f := newFixture(t, jobs, held(), affected(1), running(7, stored), affected(1), affected(1), affected(1))
	ctx := messaging.WithDeadLetter(t.Context(), messaging.DeadLetter{Attempts: 1, Errored: true, Err: cause.Error()})
	if err := f.service.Exhausted(ctx, follow); err != nil {
		t.Fatalf("exhausted = %v", err)
	}
	var end []any
	for _, c := range f.rec.Calls() {
		if c.Op == x && strings.Contains(c.SQL, "SET state =") {
			end = c.Args
		}
	}
	var state, reason string
	for _, a := range end {
		if s, ok := a.(string); ok && s == string(ingest.StateFailed) {
			state = s
		}
		if s, ok := a.(string); ok && strings.Contains(s, cause.Error()) {
			reason = s
		}
	}
	if state == "" || reason == "" {
		t.Errorf("end args = %v, want failed with %q", end, cause)
	}
	events := outboxtest.Committed(t, f.rec)
	if len(events) != 1 || events[0].Type != ingest.IngestEnded.Type() {
		t.Fatalf("committed events = %v, want one %s", events, ingest.IngestEnded.Type())
	}
	var data ingest.IngestEndedData
	if err := json.Unmarshal(events[0].Data, &data); err != nil {
		t.Fatal(err)
	}
	if data.Outcome != ingest.StateFailed || !strings.Contains(data.Error, cause.Error()) {
		t.Errorf("ingest ended = %+v, want failed with %q", data, cause)
	}
}

func TestExhausted_ARepeatedDeadLetterChangesNothing(t *testing.T) {
	f := newFixture(t, memory.New(), held(), affected(0))
	ctx := messaging.WithDeadLetter(t.Context(), messaging.DeadLetter{Attempts: 1, Errored: true, Err: "the follow failed"})
	if err := f.service.Exhausted(ctx, follow); err != nil {
		t.Fatalf("exhausted = %v", err)
	}
	for _, c := range f.rec.Calls() {
		if strings.Contains(c.SQL, "FOR UPDATE") || strings.Contains(c.SQL, "SET state =") {
			t.Errorf("call %s %q, want no record read or ended after a repeated claim", c.Op, c.SQL)
		}
	}
	if events := outboxtest.Committed(t, f.rec); len(events) != 0 {
		t.Errorf("committed events = %v, want none", events)
	}
}
