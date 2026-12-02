package events_test

import (
	"bytes"
	"database/sql/driver"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-messaging/memory"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/events"
)

var (
	held    = strings.Repeat("a", 64)
	notHeld = strings.Repeat("b", 64)
)

func at(second int) time.Time {
	return time.Date(2026, 12, 2, 10, 0, second, 0, time.UTC)
}

func (l *stream) publishAt(typ string, when time.Time) event.Event {
	l.t.Helper()
	l.n++
	e := event.Event{
		ID: "e" + strconv.Itoa(l.n), Source: "mikoshi", Type: typ, Subject: "s" + strconv.Itoa(l.n),
		DataContentType: "application/json", Time: when, Data: []byte(`{"n":` + strconv.Itoa(l.n) + `}`),
	}
	if err := l.broker.Publish(l.t.Context(), e); err != nil {
		l.t.Fatalf("publish %s: %v", typ, err)
	}
	return e
}

type jobStream struct {
	t      *testing.T
	broker *memory.Broker
	last   map[string]uint64
}

func newJobStream(t *testing.T) *jobStream {
	return &jobStream{t: t, broker: memory.New(), last: map[string]uint64{}}
}

func newJob() string { return uuid.NewV7().String() }

func (j *jobStream) append(job, typ string, when time.Time, data any) event.Event {
	j.t.Helper()
	body, err := json.Marshal(data)
	if err != nil {
		j.t.Fatal(err)
	}
	e := event.Event{
		ID: uuid.NewV7().String(), Source: client.Source, Type: typ, Subject: job,
		DataContentType: "application/json", Time: when, Data: body,
		Extensions: map[string]string{client.ExtCorrelation: job},
	}
	seq, err := j.broker.Append(j.t.Context(), "bunrei.job."+job, j.last[job], e)
	if err != nil {
		j.t.Fatalf("append %s to job %s: %v", typ, job, err)
	}
	j.last[job] = seq
	return e
}

func (j *jobStream) queued(job, prof, sha string, when time.Time) event.Event {
	j.t.Helper()
	return j.append(job, client.TypeQueued, when, client.Queued{Profile: prof, Name: "a.json", MediaType: "application/json", Size: 2, SHA256: sha})
}

func (j *jobStream) created() int64 {
	j.t.Helper()
	info, err := j.broker.Info(j.t.Context())
	if err != nil {
		j.t.Fatalf("info: %v", err)
	}
	return info.Created.UnixNano()
}

func both(l *stream, m int, j *jobStream, b int) string {
	return strconv.FormatInt(l.created(), 10) + ":" + strconv.Itoa(m) + ":" + strconv.FormatInt(j.created(), 10) + ":" + strconv.Itoa(b)
}

func found(sha string) sqltest.Response {
	return sqltest.Response{Columns: []string{"sha256"}, Rows: [][]driver.Value{{sha}}}
}

func missing() sqltest.Response {
	return sqltest.Response{Columns: []string{"sha256"}}
}

func same(t *testing.T, got sse.Event, id string, want event.Event) {
	t.Helper()
	doc, err := event.EncodeJSON(want)
	if err != nil {
		t.Fatal(err)
	}
	if got.ID != id || !bytes.Equal(got.Data, doc) {
		t.Errorf("event = %s %s, want %s %s (%s)", got.ID, got.Data, id, want.Type, want.ID)
	}
}

func lookups(t *testing.T, rec *sqltest.Recorder, want ...string) {
	t.Helper()
	var got []string
	for _, c := range rec.Calls() {
		if c.Op == sqltest.OpQuery && len(c.Args) == 1 {
			got = append(got, c.Args[0].(string))
		}
	}
	if !slices.Equal(got, want) {
		t.Errorf("lookups = %v, want %v", got, want)
	}
}

type scene struct {
	l          *stream
	j          *jobStream
	job        string
	m1, m2, m3 event.Event
	b1, b2, b3 event.Event
}

func newScene(t *testing.T) scene {
	s := scene{l: newStream(t), j: newJobStream(t), job: newJob()}
	s.m1 = s.l.publishAt(itemType, at(1))
	s.b1 = s.j.queued(s.job, profile, held, at(2))
	s.m2 = s.l.publishAt(ctxType, at(3))
	s.b2 = s.j.append(s.job, client.TypeStarted, at(3), nil)
	s.b3 = s.j.append(s.job, client.TypeBatch, at(4), nil)
	s.m3 = s.l.publishAt(itemType, at(5))
	return s
}

func TestRoutes_MergesMikoshisJobsByTimeMikoshiFirstOnATie(t *testing.T) {
	s := newScene(t)
	h, rec := relay(t, s.l.broker, s.j.broker, 4, found(held))

	r := open(t, h, path, "")
	same(t, r.next(), both(s.l, 1, s.j, 0), s.m1)
	same(t, r.next(), both(s.l, 1, s.j, 1), s.b1)
	same(t, r.next(), both(s.l, 2, s.j, 1), s.m2)
	same(t, r.next(), both(s.l, 2, s.j, 2), s.b2)
	same(t, r.next(), both(s.l, 2, s.j, 3), s.b3)
	same(t, r.next(), both(s.l, 3, s.j, 3), s.m3)

	b4 := s.j.append(s.job, client.TypeCompleted, at(6), nil)
	same(t, r.next(), both(s.l, 3, s.j, 4), b4)
	m4 := s.l.publishAt(itemType, at(7))
	same(t, r.next(), both(s.l, 4, s.j, 4), m4)
	r.end()
	lookups(t, rec, s.job)
}

func TestRoutes_ResumesBothHalvesWithNoGapOrDuplicate(t *testing.T) {
	s := newScene(t)
	h, rec := relay(t, s.l.broker, s.j.broker, 4, found(held), found(held))

	r := open(t, h, path, both(s.l, 2, s.j, 1))
	same(t, r.next(), both(s.l, 2, s.j, 2), s.b2)
	same(t, r.next(), both(s.l, 2, s.j, 3), s.b3)
	same(t, r.next(), both(s.l, 3, s.j, 3), s.m3)
	b4 := s.j.append(s.job, client.TypeCompleted, at(6), nil)
	same(t, r.next(), both(s.l, 3, s.j, 4), b4)
	r.end()

	unread := open(t, h, path, s.l.cursor(3, "0:0"))
	same(t, unread.next(), both(s.l, 3, s.j, 1), s.b1)
	same(t, unread.next(), both(s.l, 3, s.j, 2), s.b2)
	unread.end()
	lookups(t, rec, s.job, s.job)
}

func TestRoutes_ForeignJobsAreNeverSent(t *testing.T) {
	l, j := newStream(t), newJobStream(t)
	foreign, other, mine := newJob(), newJob(), newJob()
	j.queued(foreign, profile, notHeld, at(1))
	j.append(foreign, client.TypeStarted, at(2), nil)
	j.queued(other, "other@v1", held, at(3))
	j.append(other, client.TypeStarted, at(4), nil)
	j.append("not-a-job", client.TypeStarted, at(5), nil)
	started := j.append(mine, client.TypeStarted, at(6), nil)
	m1 := l.publishAt(itemType, at(7))
	h, rec := relay(t, l.broker, j.broker, 4, missing(), missing(), missing(), found(held))

	r := open(t, h, path, "")
	same(t, r.next(), both(l, 0, j, 6), started)
	same(t, r.next(), both(l, 1, j, 6), m1)
	j.append(foreign, client.TypeBatch, at(8), nil)
	j.append(other, client.TypeCompleted, at(9), nil)
	completed := j.append(mine, client.TypeCompleted, at(10), nil)
	same(t, r.next(), both(l, 1, j, 9), completed)
	r.end()
	lookups(t, rec, foreign, notHeld, other, mine)
}

func TestRoutes_AQueuedJobMatchesByItsContentBeforeItsIngestRecord(t *testing.T) {
	l, j := newStream(t), newJobStream(t)
	job := newJob()
	h, rec := relay(t, l.broker, j.broker, 4, missing(), found(held))

	r := open(t, h, path, "")
	queued := j.queued(job, profile, held, at(1))
	same(t, r.next(), both(l, 0, j, 1), queued)
	started := j.append(job, client.TypeStarted, at(2), nil)
	same(t, r.next(), both(l, 0, j, 2), started)
	batch := j.append(job, client.TypeBatch, at(3), nil)
	same(t, r.next(), both(l, 0, j, 3), batch)
	r.end()
	lookups(t, rec, job, held)
}

func TestRoutes_RefusesABunreiHalfTheRelayDoesNotKnow(t *testing.T) {
	l, j := newStream(t), newJobStream(t)
	l.publishAt(itemType, at(1))
	job := newJob()
	j.append(job, client.TypeStarted, at(2), nil)
	j.append(job, client.TypeBatch, at(3), nil)
	h, _ := relay(t, l.broker, j.broker, 4)
	created := strconv.FormatInt(j.created(), 10)
	cases := map[string]string{
		"another creation time":  l.cursor(1, strconv.FormatInt(j.created()-1, 10)+":1"),
		"past the last sequence": l.cursor(1, created+":3"),
	}
	for name, last := range cases {
		t.Run(name, func(t *testing.T) {
			if got := problemType(t, get(h, path, last), http.StatusBadRequest); got != events.ProblemUnknownCursor {
				t.Errorf("problem type = %q, want %s", got, events.ProblemUnknownCursor)
			}
		})
	}
	before := l.cursor(1, created+":2")
	j.broker.Recreate()
	if got := problemType(t, get(h, path, before), http.StatusBadRequest); got != events.ProblemUnknownCursor {
		t.Errorf("a cursor of the recreated job stream: problem type = %q, want %s", got, events.ProblemUnknownCursor)
	}

	notReady, _ := relay(t, l.broker, unready{}, 4)
	for _, last := range []string{"", l.cursor(1, "0:0"), before} {
		if p := problemOf(t, get(notReady, path, last), http.StatusServiceUnavailable); p.Detail != events.ErrNotReady.Error() {
			t.Errorf("Last-Event-ID %q: problem = %+v, want the 503 of a job stream that is not ready", last, p)
		}
	}
}

func TestRoutes_ARecreatedJobStreamEndsALiveRead(t *testing.T) {
	l, j := newStream(t), newJobStream(t)
	job := newJob()
	started := j.append(job, client.TypeStarted, at(1), nil)
	h, _ := relay(t, l.broker, j.broker, 4, found(held))

	r := open(t, h, path, "")
	got := r.next()
	same(t, got, both(l, 0, j, 1), started)
	j.broker.Recreate()
	r.ended()

	if typ := problemType(t, get(h, path, got.ID), http.StatusBadRequest); typ != events.ProblemUnknownCursor {
		t.Errorf("the reconnect: problem type = %q, want %s", typ, events.ProblemUnknownCursor)
	}
}

func TestRoutes_TypesLimitTheMergedRead(t *testing.T) {
	l, j := newStream(t), newJobStream(t)
	job := newJob()
	m1 := l.publishAt(itemType, at(1))
	j.queued(job, profile, held, at(2))
	j.append(job, client.TypeStarted, at(3), nil)
	l.publishAt(ctxType, at(4))
	completed := j.append(job, client.TypeCompleted, at(5), nil)
	m3 := l.publishAt(itemType, at(6))
	h, rec := relay(t, l.broker, j.broker, 4, missing(), found(held), missing(), found(held))

	q := url.Values{"type": {itemType, client.TypeCompleted}}
	r := open(t, h, path+"?"+q.Encode(), "")
	same(t, r.next(), both(l, 1, j, 0), m1)
	same(t, r.next(), both(l, 1, j, 3), completed)
	same(t, r.next(), both(l, 3, j, 3), m3)
	r.end()

	bunreiOnly := open(t, h, path+"?type="+client.TypeCompleted, "")
	same(t, bunreiOnly.next(), both(l, 0, j, 3), completed)
	bunreiOnly.end()
	lookups(t, rec, job, held, job, held)

	own := open(t, h, path+"?type="+itemType, "")
	same(t, own.next(), both(l, 1, j, 0), m1)
	same(t, own.next(), both(l, 3, j, 0), m3)
}

func TestRoutes_AMikoshiOnlyReadChecksAndCarriesTheBunreiHalf(t *testing.T) {
	l, j := newStream(t), newJobStream(t)
	l.publishAt(itemType, at(1))
	job := newJob()
	j.append(job, client.TypeStarted, at(2), nil)
	j.append(job, client.TypeBatch, at(3), nil)
	m2 := l.publishAt(itemType, at(4))
	h, rec := relay(t, l.broker, j.broker, 4)
	own := path + "?type=" + itemType
	created := strconv.FormatInt(j.created(), 10)

	carried := open(t, h, own, both(l, 1, j, 2))
	same(t, carried.next(), both(l, 2, j, 2), m2)
	carried.end()

	unread := open(t, h, own, l.cursor(1, "0:0"))
	same(t, unread.next(), both(l, 2, j, 0), m2)
	unread.end()
	lookups(t, rec)

	cases := map[string]string{
		"another creation time":  l.cursor(1, strconv.FormatInt(j.created()-1, 10)+":1"),
		"past the last sequence": l.cursor(1, created+":3"),
	}
	for name, last := range cases {
		t.Run(name, func(t *testing.T) {
			if got := problemType(t, get(h, own, last), http.StatusBadRequest); got != events.ProblemUnknownCursor {
				t.Errorf("problem type = %q, want %s", got, events.ProblemUnknownCursor)
			}
		})
	}
	before := both(l, 1, j, 2)
	j.broker.Recreate()
	if got := problemType(t, get(h, own, before), http.StatusBadRequest); got != events.ProblemUnknownCursor {
		t.Errorf("a cursor of the recreated job stream: problem type = %q, want %s", got, events.ProblemUnknownCursor)
	}

	notReady, _ := relay(t, l.broker, unready{}, 4)
	for _, last := range []string{"", l.cursor(1, "0:0")} {
		if p := problemOf(t, get(notReady, own, last), http.StatusServiceUnavailable); p.Detail != events.ErrNotReady.Error() {
			t.Errorf("Last-Event-ID %q: problem = %+v, want the 503 of a job stream that is not ready", last, p)
		}
	}
}
