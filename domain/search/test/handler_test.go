package search_test

import (
	"context"
	"database/sql/driver"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/standards-lab/go-messaging/outbox"
	msgpg "github.com/standards-lab/go-messaging/postgres"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/internal/outboxtest"
)

const (
	contextID = "0190a5d1-7a2b-7c3d-8e4f-0000000000c1"
	path      = "/contexts/" + contextID + "/search?q=harbor"
)

var itemColumns = []string{"id", "type", "name", "media_type", "sha256", "size", "route", "kind", "duration", "created_at"}

type embedder func(ctx context.Context) ([]float32, error)

func (e embedder) Embed(ctx context.Context, _ string) ([]float32, error) { return e(ctx) }

func service(t *testing.T, embed search.Embedder, responses ...sqltest.Response) (*search.Service, *sqltest.Recorder) {
	t.Helper()
	pool, rec := sqltest.Open(t, responses...)
	db := data.New(sqlate.Wrap(pool, sqltest.ReturningDialect{}), query.MustCatalog(query.Patterns()))
	ob, err := outbox.New(msgpg.Outbox())
	if err != nil {
		t.Fatal(err)
	}
	events := outboxtest.Stamped(ob.Sink())
	scope := items.New(db, nil, contexts.New(db, items.FilterFields(db), events), events, "")
	policy := search.Options{RRFK: 60, Candidates: 10, EFSearch: 40, IterativeScan: "relaxed_order", DefaultSize: 10, MaxSize: 50}
	return search.New(db, scope, embed, slog.New(slog.DiscardHandler), policy), rec
}

func routes(t *testing.T, embed search.Embedder, responses ...sqltest.Response) (http.Handler, *sqltest.Recorder) {
	t.Helper()
	svc, rec := service(t, embed, responses...)
	r := web.NewRouter()
	r.Mount(web.NewModule(search.Routes(svc, slog.New(slog.DiscardHandler))))
	return r, rec
}

func covered() []sqltest.Response {
	return []sqltest.Response{
		{Columns: []string{"id", "kind", "filter"}, Rows: [][]driver.Value{{contextID, "explicit", nil}}},
		{Columns: itemColumns},
	}
}

func texts(shas ...string) sqltest.Response {
	r := sqltest.Response{Columns: []string{"text_sha256"}}
	for _, s := range shas {
		r.Rows = append(r.Rows, []driver.Value{s})
	}
	return r
}

func space(dimensions int64) sqltest.Response {
	return sqltest.Response{Columns: []string{"id", "dimensions", "metric", "query_prefix"}, Rows: [][]driver.Value{{int64(1), dimensions, "cosine", "query: "}}}
}

func vector(context.Context) ([]float32, error) { return []float32{0.1, 0.2, 0.3}, nil }

func TestRoutes_AFailedRankingAnswers503(t *testing.T) {
	terminated := sqltest.Response{Err: errors.New("FATAL: terminating connection due to administrator command")}
	cases := []struct {
		name      string
		embed     search.Embedder
		responses []sqltest.Response
	}{
		{"the lexical ranking", nil, []sqltest.Response{terminated}},
		{"the semantic ranking", embedder(vector), []sqltest.Response{space(3), texts("a"), {Affected: 1}, terminated}},
		{"the occurrences read", nil, []sqltest.Response{texts("a"), terminated}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, rec := routes(t, c.embed, append(covered(), c.responses...)...)
			res := httptest.NewRecorder()
			h.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil))
			if res.Code != http.StatusServiceUnavailable || res.Header().Get("Content-Type") != "application/problem+json" {
				t.Errorf("response = %d %s, want a 503 problem response (body %s)", res.Code, res.Header().Get("Content-Type"), res.Body)
			}
			if rec.Pending() != 0 {
				t.Errorf("%d scripted responses unconsumed, want the search to reach the failing read", rec.Pending())
			}
		})
	}
}

func TestRoutes_ACancelledCallerIsNotAFailedRanking(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	h, _ := routes(t, embedder(func(context.Context) ([]float32, error) {
		cancel()
		return vector(ctx)
	}), append(covered(), space(3))...)
	res := httptest.NewRecorder()
	h.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil).WithContext(ctx))
	if res.Code != http.StatusInternalServerError {
		t.Errorf("status = %d, want 500, the caller's cancellation, not a failed ranking's 503 (body %s)", res.Code, res.Body)
	}
}

func TestService_SearchWrapsAFailedRankingsCause(t *testing.T) {
	cause := errors.New("FATAL: terminating connection")
	svc, _ := service(t, nil, append(covered(), sqltest.Response{Err: cause})...)
	_, err := svc.Search(t.Context(), search.Request{Context: contextID, Query: "harbor"})
	if !errors.Is(err, search.ErrRankingFailed) || !errors.Is(err, cause) {
		t.Errorf("Search = %v, want ErrRankingFailed wrapping the cause", err)
	}
}
