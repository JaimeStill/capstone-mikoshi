package events_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/memory"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/events"
)

const (
	path       = "/events"
	failsafe   = 10 * time.Second
	itemType   = "mikoshi.item.created"
	ctxType    = "mikoshi.context.created"
	bunreiHalf = "1700000000000000000:7"
	profile    = "standard@v1"
)

func routes(t *testing.T, h messaging.History, maxReads int) http.Handler {
	t.Helper()
	handler, _ := relay(t, h, nil, maxReads)
	return handler
}

func relay(t *testing.T, h messaging.History, jobs messaging.History, maxReads int, responses ...sqltest.Response) (http.Handler, *sqltest.Recorder) {
	t.Helper()
	var cfg web.Config
	if err := cfg.Finalize(""); err != nil {
		t.Fatal(err)
	}
	pool, rec := sqltest.Open(t, responses...)
	db := data.New(sqlate.Wrap(pool, sqltest.Dialect{}), query.MustCatalog(query.Patterns()))
	opts := events.Options{Prefix: "mikoshi", MaxReads: maxReads, Items: catalog}
	if jobs != nil {
		opts.Jobs = &events.Jobs{Stream: jobs, Prefix: "bunrei.job", Profile: profile}
	}
	r := web.NewRouter()
	svc := events.New(db, h, opts)
	r.Mount(web.NewModule(events.Routes(svc, cfg.EventStream(web.EventStreamOptions{}), slog.New(slog.DiscardHandler))))
	return r, rec
}

type contents map[string]string

func (c contents) Content(_ context.Context, id string) (string, bool, error) {
	sha, ok := c[id]
	return sha, ok, nil
}

type stream struct {
	t      *testing.T
	broker *memory.Broker
	n      int
}

func newStream(t *testing.T) *stream {
	return &stream{t: t, broker: memory.New()}
}

func (l *stream) publish(typ string) event.Event {
	l.t.Helper()
	l.n++
	e := event.Event{
		ID: "e" + strconv.Itoa(l.n), Source: "mikoshi", Type: typ, Subject: "s" + strconv.Itoa(l.n),
		DataContentType: "application/json", Time: time.Date(2026, 12, 2, 10, 0, l.n, 0, time.UTC),
		Data: []byte(`{"n":` + strconv.Itoa(l.n) + `}`), Extensions: map[string]string{"layer": "mikoshi"},
	}
	if err := l.broker.Publish(l.t.Context(), e); err != nil {
		l.t.Fatalf("publish %s: %v", typ, err)
	}
	return e
}

func (l *stream) created() int64 {
	l.t.Helper()
	info, err := l.broker.Info(l.t.Context())
	if err != nil {
		l.t.Fatalf("info: %v", err)
	}
	return info.Created.UnixNano()
}

func (l *stream) cursor(seq int, bunrei string) string {
	return strconv.FormatInt(l.created(), 10) + ":" + strconv.Itoa(seq) + ":" + bunrei
}

type pipeWriter struct {
	header http.Header
	status chan int
	once   sync.Once
	out    *io.PipeWriter
}

func (w *pipeWriter) Header() http.Header { return w.header }

func (w *pipeWriter) WriteHeader(code int) { w.once.Do(func() { w.status <- code }) }

func (w *pipeWriter) Write(p []byte) (int, error) {
	w.WriteHeader(http.StatusOK)
	return w.out.Write(p)
}

func (w *pipeWriter) Flush() {}

type live struct {
	t      *testing.T
	ctx    context.Context
	cancel context.CancelFunc
	dec    *sse.Decoder
	done   chan struct{}
}

func open(t *testing.T, h http.Handler, target, last string) *live {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), failsafe)
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if last != "" {
		req.Header.Set("Last-Event-ID", last)
	}
	pr, pw := io.Pipe()
	w := &pipeWriter{header: http.Header{}, status: make(chan int, 1), out: pw}
	l := &live{t: t, ctx: ctx, cancel: cancel, dec: sse.NewDecoder(pr), done: make(chan struct{})}
	go func() {
		defer close(l.done)
		h.ServeHTTP(w, req)
		_ = pw.Close()
	}()
	t.Cleanup(l.end)
	select {
	case code := <-w.status:
		if code != http.StatusOK || w.header.Get("Content-Type") != "text/event-stream" {
			t.Fatalf("status = %d, Content-Type %q, want a 200 event stream", code, w.header.Get("Content-Type"))
		}
	case <-l.done:
		t.Fatal("the read returned before it answered")
	}
	return l
}

func (l *live) next() sse.Event {
	l.t.Helper()
	e, err := l.dec.Next()
	if err != nil {
		l.t.Fatalf("next event: %v", err)
	}
	return e
}

func (l *live) end() {
	l.cancel()
	for {
		if _, err := l.dec.Next(); err != nil {
			break
		}
	}
	<-l.done
}

func (l *live) ended() {
	l.t.Helper()
	e, err := l.dec.Next()
	if !errors.Is(err, io.EOF) {
		l.t.Fatalf("next = %+v, %v, want the stream ended with nothing more", e, err)
	}
	if l.ctx.Err() != nil {
		l.t.Fatal("the stream ended by its failsafe, not by itself")
	}
	<-l.done
}

func get(h http.Handler, target, last string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	ctx, cancel := context.WithTimeout(context.Background(), failsafe/2)
	defer cancel()
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if last != "" {
		req.Header.Set("Last-Event-ID", last)
	}
	h.ServeHTTP(rec, req)
	return rec
}

type problem struct {
	Type   string `json:"type"`
	Detail string `json:"detail"`
}

func problemOf(t *testing.T, rec *httptest.ResponseRecorder, status int) problem {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d (body %s), want %d", rec.Code, rec.Body, status)
	}
	var p problem
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatalf("problem body %s: %v", rec.Body, err)
	}
	return p
}

func problemType(t *testing.T, rec *httptest.ResponseRecorder, status int) string {
	t.Helper()
	return problemOf(t, rec, status).Type
}

func expect(t *testing.T, got sse.Event, id string, want event.Event) {
	t.Helper()
	if got.ID != id {
		t.Errorf("id = %q, want %q", got.ID, id)
	}
	doc, err := event.EncodeJSON(want)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got.Data, doc) {
		t.Errorf("data = %s, want %s", got.Data, doc)
	}
	if decoded, err := event.DecodeJSON(got.Data); err != nil || decoded.ID != want.ID || decoded.Extensions["layer"] != "mikoshi" {
		t.Errorf("DecodeJSON = %+v, %v, want event %s with its extension", decoded, err, want.ID)
	}
}

func TestRoutes_ReadServesEachEventAsCloudEventsJSONUnderItsCursor(t *testing.T) {
	l := newStream(t)
	first, second := l.publish(itemType), l.publish(ctxType)
	h := routes(t, l.broker, 4)

	r := open(t, h, path, "")
	expect(t, r.next(), l.cursor(1, "0:0"), first)
	expect(t, r.next(), l.cursor(2, "0:0"), second)
	third := l.publish(itemType)
	expect(t, r.next(), l.cursor(3, "0:0"), third)
}

func TestRoutes_TypesLimitTheRead(t *testing.T) {
	l := newStream(t)
	a1 := l.publish(itemType)
	l.publish(ctxType)
	a3 := l.publish(itemType)
	h := routes(t, l.broker, 4)

	r := open(t, h, path+"?type="+itemType+"&type=bunrei.job.done", "")
	expect(t, r.next(), l.cursor(1, "0:0"), a1)
	expect(t, r.next(), l.cursor(3, "0:0"), a3)
	l.publish(ctxType)
	a5 := l.publish(itemType)
	expect(t, r.next(), l.cursor(5, "0:0"), a5)

	both := open(t, h, path+"?type="+itemType+"&type="+ctxType, "")
	for seq := 1; seq <= 5; seq++ {
		if got := both.next(); got.ID != l.cursor(seq, "0:0") {
			t.Errorf("both types: id = %q, want %q", got.ID, l.cursor(seq, "0:0"))
		}
	}
}

func TestRoutes_ResumesAfterTheCursorWithNoGapOrDuplicate(t *testing.T) {
	l := newStream(t)
	l.publish(itemType)
	second, third := l.publish(ctxType), l.publish(itemType)
	h := routes(t, l.broker, 4)

	r := open(t, h, path, l.cursor(1, "0:0"))
	expect(t, r.next(), l.cursor(2, "0:0"), second)
	expect(t, r.next(), l.cursor(3, "0:0"), third)
	fourth := l.publish(ctxType)
	expect(t, r.next(), l.cursor(4, "0:0"), fourth)

	atLast := open(t, h, path, l.cursor(4, "0:0"))
	fifth := l.publish(itemType)
	expect(t, atLast.next(), l.cursor(5, "0:0"), fifth)
}

func TestRoutes_WithIngestOffWritesTheBunreiHalfAsUnread(t *testing.T) {
	l := newStream(t)
	l.publish(itemType)
	second := l.publish(ctxType)
	h := routes(t, l.broker, 4)

	r := open(t, h, path, l.cursor(1, bunreiHalf))
	expect(t, r.next(), l.cursor(2, "0:0"), second)
	third := l.publish(itemType)
	expect(t, r.next(), l.cursor(3, "0:0"), third)
}

func TestRoutes_RefusesACursorTheRelayDoesNotKnow(t *testing.T) {
	l := newStream(t)
	l.publish(itemType)
	l.publish(itemType)
	h := routes(t, l.broker, 4)
	created := strconv.FormatInt(l.created(), 10)
	cases := map[string]string{
		"a bare sequence":            "2",
		"the MIKOSHI half alone":     created + ":1",
		"five parts":                 created + ":1:0:0:0",
		"a malformed MIKOSHI half":   "0:1:0:0",
		"a signed sequence":          created + ":+1:0:0",
		"a malformed BUNREI half":    created + ":1:0:5",
		"another creation time":      strconv.FormatInt(l.created()-1, 10) + ":1:0:0",
		"past the last sequence":     created + ":3:0:0",
		"past it with a BUNREI half": created + ":3:" + bunreiHalf,
	}
	for name, last := range cases {
		t.Run(name, func(t *testing.T) {
			if got := problemType(t, get(h, path, last), http.StatusBadRequest); got != events.ProblemUnknownCursor {
				t.Errorf("problem type = %q, want %s", got, events.ProblemUnknownCursor)
			}
		})
	}
	before := l.cursor(2, "0:0")
	l.broker.Recreate()
	l.publish(itemType)
	l.publish(itemType)
	if got := problemType(t, get(h, path, before), http.StatusBadRequest); got != events.ProblemUnknownCursor {
		t.Errorf("a cursor of the recreated stream: problem type = %q, want %s", got, events.ProblemUnknownCursor)
	}
}

func TestRoutes_RefusesATypeTheBrokerCannotFilterOn(t *testing.T) {
	h := routes(t, newStream(t).broker, 4)
	for _, typ := range []string{"", "mikoshi..created", "mikoshi.*", "mikoshi.>"} {
		got := problemType(t, get(h, path+"?type="+typ, ""), http.StatusBadRequest)
		if got == events.ProblemUnknownCursor {
			t.Errorf("type %q: problem type = %q, want the plain 400", typ, got)
		}
	}
}

func TestRoutes_ARecreatedStreamEndsALiveRead(t *testing.T) {
	l := newStream(t)
	first := l.publish(itemType)
	h := routes(t, l.broker, 4)

	r := open(t, h, path, "")
	got := r.next()
	expect(t, got, l.cursor(1, "0:0"), first)
	l.broker.Recreate()
	r.ended()

	if typ := problemType(t, get(h, path, got.ID), http.StatusBadRequest); typ != events.ProblemUnknownCursor {
		t.Errorf("the reconnect: problem type = %q, want %s", typ, events.ProblemUnknownCursor)
	}
}

func TestRoutes_AReadPastMaxReadsIs503(t *testing.T) {
	l := newStream(t)
	l.publish(itemType)
	h := routes(t, l.broker, 1)

	r := open(t, h, path, "")
	r.next()
	if p := problemOf(t, get(h, path, ""), http.StatusServiceUnavailable); p.Detail != events.ErrBusy.Error() {
		t.Errorf("problem = %+v, want the plain 503 of a busy relay", p)
	}
	r.end()

	again := open(t, h, path, "")
	again.next()
}

type unready struct{ messaging.History }

func (unready) Info(context.Context) (messaging.StreamInfo, error) {
	return messaging.StreamInfo{}, errors.New("nats: not started")
}

func TestRoutes_AStreamThatCannotBeDescribedIs503(t *testing.T) {
	l := newStream(t)
	l.publish(itemType)
	h := routes(t, unready{}, 1)
	for _, last := range []string{"", l.cursor(1, "0:0"), ""} {
		if p := problemOf(t, get(h, path, last), http.StatusServiceUnavailable); p.Detail != events.ErrNotReady.Error() {
			t.Errorf("Last-Event-ID %q: problem = %+v, want the 503 of a stream that is not ready", last, p)
		}
	}
}

func TestRoutes_AReadReturnsOnceItsRequestEnds(t *testing.T) {
	l := newStream(t)
	h := routes(t, l.broker, 4)

	r := open(t, h, path, "")
	r.cancel()
	select {
	case <-r.done:
	case <-time.After(failsafe / 2):
		t.Fatal("the read outlived its request")
	}
}
