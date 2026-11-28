package chat

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/standards-lab/go-database"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
)

type handler struct {
	service *Service
	limits  web.Limits
}

// Routes builds the layer's route group, /contexts, which the composition
// root mounts beside the contexts layer's group of the same prefix: the
// create of a session under a context, a POST of /{id}/sessions with no
// body, answering 201 with the session and a Location of the request's
// path, then the session's id; the paged read of a context's sessions,
// newest first, a GET of /{id}/sessions under limits; the read of one
// session with its turns, a GET of /{id}/sessions/{session}; and the save
// and unsave of a session, a PUT and a DELETE of
// /{id}/sessions/{session}/saved, each answering 204 whether or not the
// session was saved before. logger records the cause of every 5xx the
// group's error writer sends. Every refusal is a problem response: a
// malformed id, a sort or filter, or a cursor the read did not issue a
// 400, an unknown context or session, or a session of another context, a
// 404, and an unreachable database a 503.
func Routes(service *Service, limits web.Limits, logger *slog.Logger) *web.Group {
	h := &handler{service: service, limits: limits}
	g := web.NewGroup("/contexts")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("POST", "/{id}/sessions", h.create)
	g.HandleErr("GET", "/{id}/sessions", h.list)
	g.HandleErr("GET", "/{id}/sessions/{session}", h.find)
	g.HandleErr("PUT", "/{id}/sessions/{session}/saved", h.save)
	g.HandleErr("DELETE", "/{id}/sessions/{session}/saved", h.unsave)
	return g
}

func (h *handler) create(w http.ResponseWriter, r *http.Request) error {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	session, err := h.service.Create(r.Context(), contextID)
	if err != nil {
		return err
	}
	w.Header().Set("Location", r.URL.Path+"/"+session.ID)
	return web.WriteJSON(w, http.StatusCreated, session)
}

func (h *handler) list(w http.ResponseWriter, r *http.Request) error {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	q, err := web.ParseQuery(r.URL.Query(), h.limits)
	if err != nil {
		return err
	}
	sessions, paging, err := h.service.Sessions(r.Context(), contextID, q)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, web.NewPage(sessions, q, paging))
}

func (h *handler) find(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	t, err := h.service.Find(r.Context(), contextID, id)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, t)
}

func (h *handler) save(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	if err := h.service.Save(r.Context(), contextID, id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *handler) unsave(w http.ResponseWriter, r *http.Request) error {
	contextID, id, err := sessionPath(r)
	if err != nil {
		return err
	}
	if err := h.service.Unsave(r.Context(), contextID, id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func sessionPath(r *http.Request) (string, string, error) {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return "", "", err
	}
	id, err := web.PathUUID(r, "session")
	if err != nil {
		return "", "", err
	}
	return contextID, id, nil
}

func status(err error) (web.Problem, bool) {
	switch {
	case errors.Is(err, ErrValidation), errors.Is(err, query.ErrDirectives):
		return web.Problem{Status: http.StatusBadRequest}, true
	case errors.Is(err, ErrContextNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrContextNotFound.Error()}, true
	case errors.Is(err, ErrSessionNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrSessionNotFound.Error()}, true
	case errors.Is(err, database.ErrNotReady), errors.Is(err, sqlate.ErrConnectionFailed):
		return web.Problem{Status: http.StatusServiceUnavailable}, true
	}
	return web.Problem{}, false
}
