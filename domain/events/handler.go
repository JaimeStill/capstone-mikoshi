package events

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"

	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-web-sdk"
)

const (
	typeParam  = "type"
	itemParam  = "item"
	startParam = "start"
	lastHeader = "Last-Event-ID"
)

type handler struct {
	service *Service
	stream  web.EventStream
	logger  *slog.Logger
}

// Routes builds the layer's route group, /events: the read of the MIKOSHI
// stream merged with Mikoshi's jobs in BUNREI_JOBS, a GET of the group's
// root, which serves web-app-sdk's event wire contract through stream.
// Each event's id is its relay cursor, <MIKOSHI
// created>:<sequence>:<BUNREI_JOBS created>:<sequence>, and its data the
// event's CloudEvents 1.0 JSON-format document; each type query parameter
// limits the read to that type, and an item query parameter to the events
// of that item, its content, and Mikoshi's jobs over its content. A
// request without Last-Event-ID reads from each stream's oldest event, or
// after each stream's last event as the read opens under start=end, and
// one with it after the cursor it carries, whatever its start. The read
// answers 200 and lasts until its request or the run context ends, or a
// stream it follows is deleted or recreated under it, when it ends with
// nothing more written. logger records the cause of every 5xx the group's
// error writer sends, and of a read that ends with an error. Every refusal
// is a problem response: a type go-messaging cannot filter on, an item
// that is not a UUID, a start other than end, or an item or start given
// more than once or empty a 400, an item that does not exist a 404, a
// cursor the relay does not know a 400 of type [ProblemUnknownCursor], and
// a read past the service's most reads or of a stream that cannot be
// described a 503.
func Routes(service *Service, stream web.EventStream, logger *slog.Logger) *web.Group {
	h := &handler{service: service, stream: stream, logger: logger}
	g := web.NewGroup("/events")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("GET", "", h.read)
	return g
}

func (h *handler) read(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	req := Request{Types: q[typeParam], Last: r.Header.Get(lastHeader)}
	var err error
	if req.Item, err = single(q, itemParam); err != nil {
		return err
	}
	if req.Start, err = single(q, startParam); err != nil {
		return err
	}
	read, err := h.service.Open(r.Context(), req)
	if err != nil {
		return err
	}
	defer read.Close()
	err = h.stream.Serve(w, r, func(ctx context.Context, s *web.EventSender) error {
		return read.Run(ctx, func(e Event) error {
			return s.Send(sse.Event{ID: e.ID, Data: e.Data})
		})
	})
	if err != nil && r.Context().Err() == nil {
		h.logger.WarnContext(r.Context(), "events: the read ended with an error", "error", err)
	}
	return nil
}

func single(q url.Values, name string) (string, error) {
	values, ok := q[name]
	switch {
	case !ok:
		return "", nil
	case len(values) != 1 || values[0] == "":
		return "", fmt.Errorf("%w: %s takes one value", ErrValidation, name)
	}
	return values[0], nil
}

func status(err error) (web.Problem, bool) {
	switch {
	case errors.Is(err, ErrUnknownCursor):
		return web.Problem{Type: ProblemUnknownCursor, Status: http.StatusBadRequest}, true
	case errors.Is(err, ErrValidation):
		return web.Problem{Status: http.StatusBadRequest}, true
	case errors.Is(err, ErrItemNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrItemNotFound.Error()}, true
	case errors.Is(err, ErrBusy):
		return web.Problem{Status: http.StatusServiceUnavailable, Detail: ErrBusy.Error()}, true
	case errors.Is(err, ErrNotReady):
		return web.Problem{Status: http.StatusServiceUnavailable, Detail: ErrNotReady.Error()}, true
	}
	return web.Problem{}, false
}
