package items

import (
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"os"

	"github.com/standards-lab/go-database"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/upload"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
)

type handler struct {
	service   *Service
	limits    web.Limits
	records   web.Transfer
	downloads web.Transfer
	limit     int64
}

// Routes builds the layer's route group, /items: the record create, the
// read by id, the paged read of every item, under limits, or, with a
// sha256 query parameter, of the items over that content, and the delete
// by id, which answers 204 once the item and its references are gone, and
// the read of an item's content, a GET or HEAD of /{id}/content, which
// serves its blob's bytes as a download named by the item, under its media
// type and its SHA-256 as a strong ETag, answering a matching
// If-None-Match with 304; downloads sets the connection's write deadline
// for the content's size. The record create is a POST of a JSON body named
// by its Content-Disposition file name, read under records, whose limit
// bounds the body and whose rate sets the connection's deadlines; it
// answers 201 with the item and a Location of the request's path, then the
// item's id. logger records the cause of every 5xx the group's error
// writer sends. Every refusal is a problem response: a malformed id or
// sha256, a sort or filter, a cursor the read did not issue, a record with
// no name or a body that is not JSON a 400, an unknown item a 404, a body
// slower than the rate a 408, a body over the limit a 413, and an
// unreachable database a 503. A zero records or downloads Transfer is a
// wiring defect and panics.
func Routes(service *Service, limits web.Limits, records, downloads web.Transfer, logger *slog.Logger) *web.Group {
	downloads.Limit()
	h := &handler{service: service, limits: limits, records: records, downloads: downloads, limit: records.Limit()}
	g := web.NewGroup("/items")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("POST", "", h.create)
	g.HandleErr("GET", "", h.list)
	g.HandleErr("GET", "/{id}", h.find)
	g.HandleErr("GET", "/{id}/content", h.content)
	g.HandleErr("DELETE", "/{id}", h.delete)
	return g
}

// ReferenceRoutes builds the layer's second route group, /contexts, which
// the composition root mounts beside the contexts layer's group of the
// same prefix: the paged read of the items a context covers, a GET of
// /{id}/items under limits; the read of a reference, a GET of
// /{id}/items/{item}, answering 204 when the item is placed in the context
// and 404 when it is not; the placing of an item in a context, a PUT of the
// same path; and the withdrawing of its reference, a DELETE of the same
// path, each answering 204 whether or not the reference was in place
// before. logger records the cause of every 5xx the group's error
// writer sends. Every refusal is a problem response: a malformed id, a
// sort or filter, or a cursor the read did not issue a 400, an unknown
// context or item a 404, a query context a 409, and an unreachable
// database a 503.
func ReferenceRoutes(service *Service, limits web.Limits, logger *slog.Logger) *web.Group {
	h := &handler{service: service, limits: limits}
	g := web.NewGroup("/contexts")
	g.SetErrorWriter(web.NewErrorWriter(logger, status))
	g.HandleErr("GET", "/{id}/items", h.covered)
	g.HandleErr("GET", "/{id}/items/{item}", h.placed)
	g.HandleErr("PUT", "/{id}/items/{item}", h.place)
	g.HandleErr("DELETE", "/{id}/items/{item}", h.withdraw)
	return g
}

// Completion returns the Complete function of go-web-sdk's upload
// handler: it creates the file item for the completed upload through
// [Service.CreateFile] and answers 201 with the item and a Location of
// base, the path the /items group is mounted at, then the item's id. A
// repeated or overlapping completion of one upload answers with the same
// item. A completion whose content and name match another upload's file
// item answers 200 with that item and its Location, creating none. An
// error is returned to the upload handler, which writes it as a problem
// and keeps the upload, so the client may repeat the completing request.
func Completion(service *Service, base string) func(http.ResponseWriter, *http.Request, upload.File, io.Reader) error {
	return func(w http.ResponseWriter, r *http.Request, f upload.File, content io.Reader) error {
		item, matched, err := service.CreateFile(r.Context(), CreateFile{
			UploadID:  f.ID,
			Name:      f.Name,
			MediaType: f.MediaType,
			SHA256:    f.Digest,
			Size:      f.Length,
		}, content)
		if err != nil {
			return err
		}
		w.Header().Set("Location", base+"/"+item.ID)
		if matched {
			return web.WriteJSON(w, http.StatusOK, item)
		}
		return web.WriteJSON(w, http.StatusCreated, item)
	}
}

func (h *handler) create(w http.ResponseWriter, r *http.Request) error {
	name, err := recordName(r)
	if err != nil {
		return err
	}
	if err := h.records.WidenUpload(w, r); err != nil {
		return err
	}
	content, err := io.ReadAll(http.MaxBytesReader(w, r.Body, h.limit))
	switch {
	case err == nil:
	case errors.Is(err, os.ErrDeadlineExceeded):
		return web.Problem{Status: http.StatusRequestTimeout, Detail: "the record arrived slower than the transfer rate allows"}
	default:
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			return &web.BodyError{TooLarge: true, Reason: fmt.Sprintf("exceeds the %d-byte limit", h.limit)}
		}
		return &web.BodyError{Reason: "the record broke off before its end"}
	}
	item, err := h.service.CreateRecord(r.Context(), CreateRecord{Name: name}, content)
	if err != nil {
		return err
	}
	w.Header().Set("Location", r.URL.Path+"/"+item.ID)
	return web.WriteJSON(w, http.StatusCreated, item)
}

func recordName(r *http.Request) (string, error) {
	cd := r.Header.Get("Content-Disposition")
	if cd == "" {
		return "", fmt.Errorf("%w: a record requires a Content-Disposition file name", ErrValidation)
	}
	_, params, err := mime.ParseMediaType(cd)
	if err != nil {
		return "", fmt.Errorf("%w: Content-Disposition %q: %v", ErrValidation, cd, err)
	}
	return params["filename"], nil
}

func (h *handler) find(w http.ResponseWriter, r *http.Request) error {
	id, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	item, err := h.service.Find(r.Context(), id)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, item)
}

func (h *handler) content(w http.ResponseWriter, r *http.Request) error {
	id, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	item, err := h.service.Find(r.Context(), id)
	if err != nil {
		return err
	}
	if err := h.downloads.WidenDownload(w, item.Size); err != nil {
		return err
	}
	w.Header().Set("Content-Disposition", web.Attachment(item.Name))
	w.Header().Set("Cache-Control", "private, no-cache")
	o := web.Object{ContentType: item.MediaType, Size: item.Size, ETag: `"` + item.SHA256 + `"`}
	return web.WriteObject(w, r, o, func() (io.ReadCloser, error) {
		return h.service.Open(r.Context(), item.SHA256)
	})
}

func (h *handler) delete(w http.ResponseWriter, r *http.Request) error {
	id, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	if err := h.service.Delete(r.Context(), id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *handler) list(w http.ResponseWriter, r *http.Request) error {
	values := r.URL.Query()
	content, byContent := values["sha256"]
	values.Del("sha256")
	q, err := web.ParseQuery(values, h.limits)
	if err != nil {
		return err
	}
	var (
		items  []Item
		paging web.Paging
	)
	if byContent {
		items, paging, err = h.service.ListContent(r.Context(), content[0], q)
	} else {
		items, paging, err = h.service.List(r.Context(), q)
	}
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, web.NewPage(items, q, paging))
}

func (h *handler) covered(w http.ResponseWriter, r *http.Request) error {
	id, err := web.PathUUID(r, "id")
	if err != nil {
		return err
	}
	q, err := web.ParseQuery(r.URL.Query(), h.limits)
	if err != nil {
		return err
	}
	items, paging, err := h.service.Covered(r.Context(), id, q)
	if err != nil {
		return err
	}
	return web.WriteJSON(w, http.StatusOK, web.NewPage(items, q, paging))
}

func (h *handler) placed(w http.ResponseWriter, r *http.Request) error {
	contextID, itemID, err := reference(r)
	if err != nil {
		return err
	}
	placed, err := h.service.Placed(r.Context(), contextID, itemID)
	if err != nil {
		return err
	}
	if !placed {
		return ErrNotPlaced
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *handler) place(w http.ResponseWriter, r *http.Request) error {
	contextID, itemID, err := reference(r)
	if err != nil {
		return err
	}
	if err := h.service.Place(r.Context(), contextID, itemID); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *handler) withdraw(w http.ResponseWriter, r *http.Request) error {
	contextID, itemID, err := reference(r)
	if err != nil {
		return err
	}
	if err := h.service.Withdraw(r.Context(), contextID, itemID); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func reference(r *http.Request) (string, string, error) {
	contextID, err := web.PathUUID(r, "id")
	if err != nil {
		return "", "", err
	}
	itemID, err := web.PathUUID(r, "item")
	if err != nil {
		return "", "", err
	}
	return contextID, itemID, nil
}

func status(err error) (web.Problem, bool) {
	switch {
	case errors.Is(err, ErrValidation), errors.Is(err, query.ErrDirectives):
		return web.Problem{Status: http.StatusBadRequest}, true
	case errors.Is(err, ErrContextNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrContextNotFound.Error()}, true
	case errors.Is(err, ErrItemNotFound):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrItemNotFound.Error()}, true
	case errors.Is(err, ErrNotPlaced):
		return web.Problem{Status: http.StatusNotFound, Detail: ErrNotPlaced.Error()}, true
	case errors.Is(err, sql.ErrNoRows):
		return web.Problem{Status: http.StatusNotFound}, true
	case errors.Is(err, ErrQueryContext):
		return web.Problem{Status: http.StatusConflict, Detail: ErrQueryContext.Error()}, true
	case errors.Is(err, database.ErrNotReady), errors.Is(err, sqlate.ErrConnectionFailed):
		return web.Problem{Status: http.StatusServiceUnavailable}, true
	}
	return web.Problem{}, false
}
