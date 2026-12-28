package ingest

import (
	"database/sql"
	"errors"
	"log/slog"
	"net/http"

	"github.com/standards-lab/go-database"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"

	"github.com/JaimeStill/capstone-mikoshi/domain/items"
)

type handler struct {
	service *Service
}

// Routes builds the layer's route group, /items, which the composition
// root mounts beside the items layer's group of the same prefix: the retry
// of an item's ingest, a POST of /{id}/ingest/retry, which answers 202
// with the ingest state [Service.Retry] leaves, a [RetriedData]. logger
// records the cause of every 5xx the group's error writer sends. Every
// refusal is a problem response: a malformed id a 400, an unknown item or
// one whose content has no ingest record a 404, an ingest that is
// pending, running, or completed a 409 whose state member names the
// state, and an unreachable database a 503.
func Routes(service *Service, logger *slog.Logger) *web.Group {
	h := &handler{service: service}
	g := web.NewGroup("/items")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("POST", "/{id}/ingest/retry", h.retry)
	return g
}

type readHandler struct {
	reader *Reader
}

// StoryRoutes builds the route group of the read of what happened to an
// item's content, /items, which the composition root mounts whether or not
// ingest is on: a GET of /{id}/ingest, which answers 200 with a [Story],
// for an item never submitted too. logger records the cause of every 5xx
// the group's error writer sends. A malformed id is a 400, an unknown item
// a 404, and an unreachable database a 503.
func StoryRoutes(reader *Reader, logger *slog.Logger) *web.Group {
	h := &readHandler{reader: reader}
	g := web.NewGroup("/items")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("GET", "/{id}/ingest", h.story)
	return g
}

func (h *readHandler) story(w http.ResponseWriter, r *http.Request) error {
	id, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	story, err := h.reader.Story(r.Context(), id)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, story)
}

func (h *handler) retry(w http.ResponseWriter, r *http.Request) error {
	id, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	d, err := h.service.Retry(r.Context(), id)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusAccepted, d)
}

func status(err error) (web.Problem, bool) {
	if e, ok := errors.AsType[*StateError](err); ok {
		return web.Problem{Status: http.StatusConflict, Detail: ErrNotRetryable.Error(), Extras: map[string]any{"state": e.State}}, true
	}
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return web.Problem{Status: http.StatusNotFound, Detail: items.ErrItemNotFound.Error()}, true
	case errors.Is(err, ErrNoRecord):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrNoRecord.Error()}, true
	case errors.Is(err, database.ErrNotReady), errors.Is(err, sqlate.ErrConnectionFailed):
		return web.Problem{Status: http.StatusServiceUnavailable}, true
	}
	return web.Problem{}, false
}
