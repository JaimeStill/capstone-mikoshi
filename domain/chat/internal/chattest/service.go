package chattest

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-messaging/outbox"
	msgpg "github.com/standards-lab/go-messaging/postgres"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
)

// ContextID and SessionID are the context and the session the scripts
// answer in; ItemID is the item they read; RequestID is the request id a
// resumed answer runs under.
const (
	ContextID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c1"
	SessionID = "0190a5d1-7a2b-7c3d-8e4f-0000000000a1"
	ItemID    = "0190a5d1-7a2b-7c3d-8e4f-0000000000e1"
	RequestID = "req-0190a5d1"
)

// SessionsPath is the sessions path of [ContextID] under [Routes].
const SessionsPath = "/contexts/" + ContextID + "/sessions"

// Stamp is the time every scripted row carries.
var Stamp = time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)

// Policy is a service's options without an agent: 1 KiB text caps and
// reads paged two by default and three at most.
var Policy = chat.Options{ReadTextCap: 1 << 10, ExtractTextCap: 1 << 10, EventTextCap: 1 << 10, Reads: web.Limits{DefaultSize: 2, MaxSize: 3}}

// Service is [ServiceWith] of [Policy].
func Service(t *testing.T, responses ...sqltest.Response) (*chat.Service, *sqltest.Recorder) {
	t.Helper()
	return ServiceWith(t, Policy, responses...)
}

// ServiceWith returns a chat service with opts over a scripted driver
// that answers with responses in order, its contexts, items, and search
// services over the same driver and its events stamped by outboxtest, and
// the driver's recorder.
func ServiceWith(t *testing.T, opts chat.Options, responses ...sqltest.Response) (*chat.Service, *sqltest.Recorder) {
	t.Helper()
	pool, rec := sqltest.Open(t, responses...)
	db := data.New(sqlate.Wrap(pool, sqltest.ReturningDialect{}), query.MustCatalog(query.Patterns()))
	tree := contexts.New(db, items.FilterFields(db), nil)
	events := recorder(t)
	scope := items.New(db, nil, tree, events)
	finder := search.New(db, scope, nil, slog.New(slog.DiscardHandler), search.Options{RRFK: 60, Candidates: 10, DefaultSize: 2, MaxSize: 3})
	return chat.New(db, tree, scope, finder, events, opts), rec
}

func recorder(t *testing.T) *chat.Recorder {
	t.Helper()
	ob, err := outbox.New(msgpg.Outbox())
	if err != nil {
		t.Fatal(err)
	}
	return outboxtest.Stamped(ob.Sink())
}

// Routes is [RoutesWith] of [Policy].
func Routes(t *testing.T, responses ...sqltest.Response) (http.Handler, *sqltest.Recorder) {
	t.Helper()
	return RoutesWith(t, Policy, responses...)
}

// RoutesWith returns a router with the chat routes of [ServiceWith] of
// opts and responses mounted, and the driver's recorder.
func RoutesWith(t *testing.T, opts chat.Options, responses ...sqltest.Response) (http.Handler, *sqltest.Recorder) {
	t.Helper()
	s, rec := ServiceWith(t, opts, responses...)
	var cfg web.Config
	if err := cfg.Finalize(""); err != nil {
		t.Fatal(err)
	}
	r := web.NewRouter()
	r.Mount(web.NewModule(chat.Routes(s, web.Limits{DefaultSize: 10, MaxSize: 100, Cursor: true}, cfg.EventStream(web.EventStreamOptions{}), "/api/items", slog.New(slog.DiscardHandler))))
	return r, rec
}

// ServeBody serves h a request of method and path with a JSON body and
// returns the recorded response.
func ServeBody(h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	return rec
}

// SameOps fails the test unless rec recorded exactly the operations want,
// in order.
func SameOps(t *testing.T, rec *sqltest.Recorder, want ...sqltest.Op) {
	t.Helper()
	if got := rec.Ops(); !slices.Equal(got, want) {
		t.Errorf("ops = %v, want %v", got, want)
	}
}

// CallsTo returns rec's recorded calls whose SQL starts with prefix, in
// order.
func CallsTo(rec *sqltest.Recorder, prefix string) []sqltest.Call {
	var out []sqltest.Call
	for _, c := range rec.Calls() {
		if strings.HasPrefix(c.SQL, prefix) {
			out = append(out, c)
		}
	}
	return out
}
