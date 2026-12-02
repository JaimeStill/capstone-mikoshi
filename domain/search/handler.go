package search

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/standards-lab/go-database"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
)

const queryParam = "q"

var unpaged = []string{"page", "cursor", "sort"}

type handler struct {
	service *Service
	limits  web.Limits
}

// Routes builds the layer's route group, /contexts, which the composition
// root mounts beside the contexts layer's group of the same prefix: the
// search of a context, a GET of /{id}/search. Its query string carries q,
// the query; size, the number of hits, the service's default when absent
// and at most its maximum; and the filters, each a field[op]=value
// parameter under the operators of sqlate's query.Filter, in taking a
// comma-separated list and repeating the parameter adding to it. It
// answers 200 with a [Response]. logger records the cause of every 5xx the
// group's error writer sends. Every refusal is a problem response: a
// malformed id, an empty q, a page, cursor, or sort parameter, a filter the
// search does not take, an operator it does not know, a value its field
// does not read, or a size out of range a 400, an unknown context a 404,
// and an unreachable database or a failed ranking a 503.
func Routes(service *Service, logger *slog.Logger) *web.Group {
	h := &handler{service: service, limits: web.Limits{DefaultSize: service.policy.DefaultSize, MaxSize: service.policy.MaxSize}}
	g := web.NewGroup("/contexts")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("GET", "/{id}/search", h.search)
	return g
}

func (h *handler) search(w http.ResponseWriter, r *http.Request) error {
	id, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	values := r.URL.Query()
	for _, p := range unpaged {
		if _, ok := values[p]; ok {
			return &web.QueryError{Param: p, Value: values.Get(p), Reason: "a search returns one ranked list and takes no page, cursor, or sort"}
		}
	}
	q, err := web.ParseQuery(values, h.limits)
	if err != nil {
		return err
	}
	req := Request{Context: id, Size: q.Size}
	for _, f := range q.Filters {
		if f.Field == queryParam {
			if req.Query, err = queryText(f); err != nil {
				return err
			}
			continue
		}
		filter, err := filterOf(f)
		if err != nil {
			return err
		}
		req.Filters = append(req.Filters, filter)
	}
	if strings.TrimSpace(req.Query) == "" {
		return &web.QueryError{Param: queryParam, Value: req.Query, Reason: "a search requires a non-empty query"}
	}
	result, err := h.service.Search(r.Context(), req)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, newResponse(result))
}

func queryText(f web.Filter) (string, error) {
	if f.Op != "" || len(f.Values) != 1 {
		return "", &web.QueryError{Param: queryParam, Value: strings.Join(f.Values, ","), Reason: "takes one value and no operator"}
	}
	return f.Values[0], nil
}

func filterOf(f web.Filter) (query.Filter, error) {
	param := f.Field + "[" + f.Op + "]"
	value := strings.Join(f.Values, ",")
	op := query.Op(f.Op)
	switch op {
	case "":
		return query.Filter{}, &web.QueryError{Param: f.Field, Value: value, Reason: "a filter names its operator, as field[op]=value"}
	case query.OpIsNull, query.OpIsNotNull:
		return query.Filter{Field: f.Field, Op: op}, nil
	case query.OpIn:
		var list []any
		for _, v := range f.Values {
			for part := range strings.SplitSeq(v, ",") {
				list = append(list, part)
			}
		}
		return query.Filter{Field: f.Field, Op: op, Value: list}, nil
	}
	if len(f.Values) != 1 {
		return query.Filter{}, &web.QueryError{Param: param, Value: value, Reason: fmt.Sprintf("operator %q takes one value", f.Op)}
	}
	return query.Filter{Field: f.Field, Op: op, Value: f.Values[0]}, nil
}

func status(err error) (web.Problem, bool) {
	switch {
	case errors.Is(err, ErrValidation), errors.Is(err, query.ErrDirectives):
		return web.Problem{Status: http.StatusBadRequest}, true
	case errors.Is(err, ErrContextNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrContextNotFound.Error()}, true
	case errors.Is(err, database.ErrNotReady), errors.Is(err, sqlate.ErrConnectionFailed), errors.Is(err, ErrRankingFailed):
		return web.Problem{Status: http.StatusServiceUnavailable}, true
	}
	return web.Problem{}, false
}
