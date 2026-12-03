package items

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"time"
	"uuid"

	"github.com/standards-lab/docproc/route"
	"github.com/standards-lab/go-storage"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
)

// Service is the items domain service: the layer's public API, the reads,
// the file create, the record create, the analysis create, and the placing
// and withdrawing of an item's reference in a context, every operation
// delegated to the store.
type Service struct {
	store *store
	tree  *contexts.Service
}

// New constructs the service over the database the domains share, the
// object store its blobs are kept in, the contexts service it resolves a
// reference's context through, events, the recorder its commands emit
// their events through, and ingestProfile, the processing profile whose
// ingest state each read carries and whose completed ingest record gives
// a created item its duration; an empty profile, ingest off, reads every
// item pending. Construction compiles and binds the statements and
// performs no I/O.
func New(db *data.Database, objects *storage.Store, tree *contexts.Service, events *Recorder, ingestProfile string) *Service {
	return &Service{store: newStore(db, objects, events, ingestProfile), tree: tree}
}

// FilterFields returns the field contract a query context's filter is
// checked against, which the composition root passes to the contexts
// service: the fields of the item read a filter may name, route, kind, and
// duration, each with the SQL type a value is cast to. It is the list
// read's declared contract less its key, compiled over db's catalog and
// dialect, and performs no I/O.
func FilterFields(db *data.Database) []query.Field {
	return filterFields(db)
}

// Find returns the item with the given id, an analysis with its origin,
// with its content's ingest state, or sql.ErrNoRows. A malformed id is
// ErrValidation.
func (s *Service) Find(ctx context.Context, id string) (Item, error) {
	if _, err := uuid.Parse(id); err != nil {
		return Item{}, fmt.Errorf("%w: id must be a UUID", ErrValidation)
	}
	return s.ingested(ctx)(s.store.find(ctx, id))
}

func (s *Service) ingested(ctx context.Context) func(Item, error) (Item, error) {
	return func(item Item, err error) (Item, error) {
		if err != nil {
			return item, err
		}
		list := []Item{item}
		if err := s.store.ingested(ctx, list); err != nil {
			return Item{}, err
		}
		return list[0], nil
	}
}

func (s *Service) ingestedPage(ctx context.Context, list []Item, p web.Paging, err error) ([]Item, web.Paging, error) {
	if err != nil {
		return list, p, err
	}
	if err := s.store.ingested(ctx, list); err != nil {
		return nil, web.Paging{}, err
	}
	return list, p, nil
}

// List returns one page of every item, in the order of their ids, which is
// the order they were created in, each with its content's ingest state, and
// the read's paging, honoring the parsed query's page or cursor and size.
// The read takes no sort or filter, and a request naming one is
// ErrValidation. A cursor that did not come from this read unwraps to
// query.ErrDirectives.
func (s *Service) List(ctx context.Context, q web.Query) ([]Item, web.Paging, error) {
	if len(q.Sort) > 0 || len(q.Filters) > 0 {
		return nil, web.Paging{}, fmt.Errorf("%w: items are read in creation order and take no sort or filter", ErrValidation)
	}
	list, p, err := s.store.page(ctx, q)
	return s.ingestedPage(ctx, list, p, err)
}

// ListContent returns one page of the items over the content whose
// SHA-256 is sha256, in the order of their ids, each with its content's
// ingest state, and the read's paging, honoring the parsed query's page or
// cursor and size; content no item holds reads an empty page. A sha256 that
// is not 64 lowercase hex digits, or a sort or filter, is ErrValidation. A
// cursor that did not come from this read unwraps to query.ErrDirectives.
func (s *Service) ListContent(ctx context.Context, sha256 string, q web.Query) ([]Item, web.Paging, error) {
	if !hexSHA256.MatchString(sha256) {
		return nil, web.Paging{}, fmt.Errorf("%w: sha256 must be 64 lowercase hex digits", ErrValidation)
	}
	if len(q.Sort) > 0 || len(q.Filters) > 0 {
		return nil, web.Paging{}, fmt.Errorf("%w: items are read in creation order and take no sort or filter", ErrValidation)
	}
	list, p, err := s.store.pageContent(ctx, sha256, q)
	return s.ingestedPage(ctx, list, p, err)
}

// Covered returns one page of the items the context with the given id
// covers, in the order of their ids, each with its content's ingest state,
// and the read's paging, honoring the parsed query's page or cursor and
// size: the items referenced in every explicit context of its subtree, the
// context included, and the items each query context of the subtree selects
// from every item, each item once. A query context's filter is read over
// the list read, and the matches of every filter are gathered before the
// page is read. The read takes no sort or filter, and a request naming one
// is ErrValidation, as is a malformed id. An unknown context is
// ErrContextNotFound. A cursor that did not come from this read unwraps to
// query.ErrDirectives.
func (s *Service) Covered(ctx context.Context, contextID string, q web.Query) ([]Item, web.Paging, error) {
	if _, err := uuid.Parse(contextID); err != nil {
		return nil, web.Paging{}, fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	if len(q.Sort) > 0 || len(q.Filters) > 0 {
		return nil, web.Paging{}, fmt.Errorf("%w: a context's items are read in creation order and take no sort or filter", ErrValidation)
	}
	explicit, matches, err := s.cover(ctx, contextID)
	if err != nil {
		return nil, web.Paging{}, err
	}
	list, p, err := s.store.pageCovered(ctx, explicit, matches, q)
	return s.ingestedPage(ctx, list, p, err)
}

// Scope returns every item the context with the given id covers, the set
// [Service.Covered] pages, that every filter selects, in the order of
// their ids. A filter names a field of the covered read, type, route,
// kind, duration, or created_at, under the operators of sqlate's
// query.Filter, its value cast to the field's type. A malformed id, or a
// filter naming another field or holding a value its field does not
// read, is ErrValidation. An unknown context is ErrContextNotFound.
func (s *Service) Scope(ctx context.Context, contextID string, filters []query.Filter) ([]Item, error) {
	if _, err := uuid.Parse(contextID); err != nil {
		return nil, fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	explicit, matches, err := s.cover(ctx, contextID)
	if err != nil {
		return nil, err
	}
	scoped, err := s.store.scoped(ctx, explicit, matches, filters)
	if errors.Is(err, query.ErrDirectives) {
		return nil, fmt.Errorf("%w: %w", ErrValidation, err)
	}
	return scoped, err
}

func (s *Service) cover(ctx context.Context, contextID string) (explicit, matches []string, err error) {
	nodes, err := s.tree.Subtree(ctx, contextID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, fmt.Errorf("%w: %s", ErrContextNotFound, contextID)
	}
	if err != nil {
		return nil, nil, err
	}
	for _, n := range nodes {
		if n.Kind != contexts.KindQuery {
			explicit = append(explicit, n.ID)
			continue
		}
		ids, err := s.matching(ctx, n)
		if err != nil {
			return nil, nil, err
		}
		matches = append(matches, ids...)
	}
	return explicit, matches, nil
}

func (s *Service) matching(ctx context.Context, n contexts.Node) ([]string, error) {
	filters, err := n.Filter.Query()
	if err != nil {
		return nil, fmt.Errorf("items: the stored filter of context %s: %w", n.ID, err)
	}
	ids, err := s.store.matching(ctx, filters)
	if errors.Is(err, query.ErrDirectives) {
		return nil, fmt.Errorf("items: the stored filter of context %s: %v", n.ID, err)
	}
	return ids, err
}

// CreateFile creates the file item for a completed upload from its
// content, which it reads once, to its end, into a temporary file, and
// returns the item as the read presents it. It is idempotent on the
// upload id: when an item for the upload exists, it returns that item and
// reads nothing, and of two calls for one upload that overlap, both
// return the item one of them created.
//
// A file item's identity is its content and name: when another upload's
// file item has c's SHA-256 and name, CreateFile returns that item, creates
// none, and reports true; it reports false for an item the upload created.
// The match is read in the transaction that would create the item, which
// holds the content's blob row, and a unique index on the file items'
// SHA-256 and name settles any create it misses to the existing item.
//
// It routes the whole content with docproc's route package, by its
// signature and c's name and media type, and types it with that package
// from the same reading: the item takes the media type docproc gives the
// content and name, or c's media type when docproc gives
// application/octet-stream. It stores the content as the blob its SHA-256
// names, at sha256/<hex>, unless that blob is available already. The blob
// row is written pending, then the object, then the row is marked
// available in the transaction that creates the item; when the row is
// available, the item is created in the transaction that locks it. The
// transaction that creates the item emits ItemCreated; a call that
// returns an existing item, the upload's or a match, emits nothing.
// Content that is not c.Size bytes or does not match c.SHA256 is an error,
// and a malformed command is ErrValidation.
func (s *Service) CreateFile(ctx context.Context, c CreateFile, content io.Reader) (Item, bool, error) {
	if err := c.Validate(); err != nil {
		return Item{}, false, err
	}
	existing, err := s.store.byUpload(ctx, c.UploadID)
	if !errors.Is(err, sql.ErrNoRows) {
		item, err := s.ingested(ctx)(existing, err)
		return item, false, err
	}

	tmp, err := os.CreateTemp("", "mikoshi-item-*")
	if err != nil {
		return Item{}, false, fmt.Errorf("items: hold the content: %w", err)
	}
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmp.Name())
	}()
	hash := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, hash), content)
	if err != nil {
		return Item{}, false, fmt.Errorf("items: hold the content: %w", err)
	}
	if n != c.Size {
		return Item{}, false, fmt.Errorf("items: the content is %d bytes, not the %d its upload declared", n, c.Size)
	}
	if sum := hex.EncodeToString(hash.Sum(nil)); sum != c.SHA256 {
		return Item{}, false, fmt.Errorf("items: the content's SHA-256 is %s, not the %s its upload declared", sum, c.SHA256)
	}

	head, err := readHead(tmp, n)
	if err != nil {
		return Item{}, false, err
	}
	r, kind, err := sniff(tmp, n, head, c.Name, c.MediaType)
	if err != nil {
		return Item{}, false, err
	}
	c.MediaType, err = mediaType(tmp, n, head, c.Name, c.MediaType)
	if err != nil {
		return Item{}, false, err
	}
	item, matched, err := s.store.createOver(ctx, newItem{CreateFile: c, itemType: TypeFile, route: r, kind: kind}, tmp)
	item, err = s.ingested(ctx)(item, err)
	return item, matched, err
}

// CreateRecord creates a record item from content, a posted JSON value,
// and returns the item as the read presents it. The content is stored
// byte for byte as an application/json blob, by the protocol and at the
// key a file's content is, and routed by docproc's route package as a
// file's is. A record is idempotent on nothing: two calls create two
// items, over one blob when their content is the same. The transaction
// that creates the item emits ItemCreated. An empty name or content that
// is not valid JSON is ErrValidation.
func (s *Service) CreateRecord(ctx context.Context, c CreateRecord, content []byte) (Item, error) {
	if err := c.Validate(); err != nil {
		return Item{}, err
	}
	if !json.Valid(content) {
		return Item{}, fmt.Errorf("%w: the record is not valid JSON", ErrValidation)
	}
	return s.createContent(ctx, newItem{Name: c.Name, MediaType: recordMediaType, itemType: TypeRecord}, content)
}

// CreateAnalysis creates an analysis item from content, which the caller
// derived and names with c's name and media type, and returns the item as
// the read by id presents it, with its origin. The content is stored by
// the protocol and at the key a record's is, and routed as a file's is;
// the origin is stored with the item, in the transaction that creates it,
// and deleted with it. When the analysis's home, a bound analysis's target
// or any other's context, is explicit, that transaction also places the
// analysis in it by reference; under a query context nothing is placed,
// and the analysis is reached through the items read. An analysis is
// idempotent on nothing: two calls create two analyses. The transaction
// that creates the item emits ItemCreated, with the origin's context,
// target, session, turn, model, citations, and approval, then
// ContextItemAdded when it places the analysis. A malformed command is
// ErrValidation, and an unknown home, or one deleted before the placing,
// ErrContextNotFound.
func (s *Service) CreateAnalysis(ctx context.Context, c CreateAnalysis, content []byte) (Item, error) {
	if err := c.Validate(); err != nil {
		return Item{}, err
	}
	home, err := s.tree.Find(ctx, c.Origin.home())
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, fmt.Errorf("%w: %s", ErrContextNotFound, c.Origin.home())
	}
	if err != nil {
		return Item{}, err
	}
	origin := c.Origin
	if origin.Citations == nil {
		origin.Citations = []Citation{}
	}
	n := newItem{
		Name: c.Name, MediaType: c.MediaType,
		itemType: TypeAnalysis,
		origin:   &origin,
		place:    home.Kind != contexts.KindQuery,
	}
	return s.createContent(ctx, n, content)
}

func (s *Service) createContent(ctx context.Context, n newItem, content []byte) (Item, error) {
	sum := sha256.Sum256(content)
	n.SHA256 = hex.EncodeToString(sum[:])
	n.Size = int64(len(content))
	body := bytes.NewReader(content)
	head, err := readHead(body, n.Size)
	if err != nil {
		return Item{}, err
	}
	r, kind, err := sniff(body, n.Size, head, n.Name, n.MediaType)
	if err != nil {
		return Item{}, err
	}
	n.route, n.kind = r, kind
	item, _, err := s.store.createOver(ctx, n, body)
	return s.ingested(ctx)(item, err)
}

// Hold touches the row of the blob sha256 names in tx, as a create does,
// moving its update time to now and locking it for the rest of tx, so a
// reclaimer that would remove the content waits until tx ends, then finds
// the content fresh. It reports whether the content is available; a row
// that is gone or still pending is not, and a write keyed by the content
// writes nothing.
func (s *Service) Hold(ctx context.Context, tx *sqlate.Tx, sha256 string) (bool, error) {
	return s.store.hold(ctx, tx, sha256)
}

// FillDuration sets the duration, in seconds, of every item over the
// content sha256 names in tx, the transaction that holds the content's
// blob row.
func (s *Service) FillDuration(ctx context.Context, tx *sqlate.Tx, sha256 string, seconds float64) error {
	return s.store.fillDuration(ctx, tx, sha256, seconds)
}

// Open returns the content of the blob sha256 names, as it streams from
// the object store, which the caller reads and closes. Content that is not
// available may be missing, go-storage's ErrNotFound.
func (s *Service) Open(ctx context.Context, sha256 string) (io.ReadCloser, error) {
	return s.store.open(ctx, sha256)
}

// Delete deletes the item with the given id and its references, in one
// transaction that first moves the update time of the blob it names to
// now, so content no item names is stale only once its last item's
// deletion is older than the orphaned blobs' stale age, and emits
// ItemDeleted; the references it removes emit nothing. The blob and its
// object stay; the [OrphanReclaimer] removes them. An unknown item is
// sql.ErrNoRows, and a malformed id ErrValidation.
func (s *Service) Delete(ctx context.Context, id string) error {
	if _, err := uuid.Parse(id); err != nil {
		return fmt.Errorf("%w: id must be a UUID", ErrValidation)
	}
	return s.store.delete(ctx, id)
}

// Placed reports whether the item with the given id is placed in the
// context with the given id by reference. A malformed id is ErrValidation;
// an unknown context or item is not placed.
func (s *Service) Placed(ctx context.Context, contextID, itemID string) (bool, error) {
	if _, err := uuid.Parse(contextID); err != nil {
		return false, fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	if _, err := uuid.Parse(itemID); err != nil {
		return false, fmt.Errorf("%w: item id must be a UUID", ErrValidation)
	}
	return s.store.placed(ctx, contextID, itemID)
}

// Place places the item with the given id in the explicit context with the
// given id, by reference, in a transaction that emits ContextItemAdded. A
// reference already in place is left as it is, so a repeated call changes
// nothing and emits nothing. A malformed id is ErrValidation, an
// unknown context ErrContextNotFound, a query context ErrQueryContext, and
// an unknown item ErrItemNotFound. A context deleted between its read and
// the placing is ErrContextNotFound, and a context deleted after the
// placing takes the reference with it.
func (s *Service) Place(ctx context.Context, contextID, itemID string) error {
	if err := s.explicit(ctx, contextID, itemID); err != nil {
		return err
	}
	return s.store.place(ctx, contextID, itemID)
}

// Withdraw removes the reference of the item with the given id from the
// explicit context with the given id, in a transaction that emits
// ContextItemRemoved. A reference not in place is left absent, so a
// repeated call changes nothing and emits nothing. A malformed id is
// ErrValidation, an unknown context ErrContextNotFound, a query context
// ErrQueryContext, and an unknown item ErrItemNotFound.
func (s *Service) Withdraw(ctx context.Context, contextID, itemID string) error {
	if err := s.explicit(ctx, contextID, itemID); err != nil {
		return err
	}
	return s.store.withdraw(ctx, contextID, itemID)
}

func (s *Service) explicit(ctx context.Context, contextID, itemID string) error {
	if _, err := uuid.Parse(contextID); err != nil {
		return fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	if _, err := uuid.Parse(itemID); err != nil {
		return fmt.Errorf("%w: item id must be a UUID", ErrValidation)
	}
	c, err := s.tree.Find(ctx, contextID)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: %s", ErrContextNotFound, contextID)
	}
	if err != nil {
		return err
	}
	if c.Kind == contexts.KindQuery {
		return fmt.Errorf("%w: %s", ErrQueryContext, contextID)
	}
	return nil
}

func readHead(content io.ReaderAt, size int64) ([]byte, error) {
	head := make([]byte, min(size, route.HeadLen))
	if _, err := content.ReadAt(head, 0); err != nil && !errors.Is(err, io.EOF) {
		return nil, fmt.Errorf("items: read the content's head: %w", err)
	}
	return head, nil
}

func sniff(content io.ReaderAt, size int64, head []byte, name, mediaType string) (string, *string, error) {
	r, _, err := route.At(content, size, head, name, mediaType)
	if err != nil {
		return "", nil, fmt.Errorf("items: route the content: %w", err)
	}
	var kind *string
	if k := route.Identify(head); k != route.Unknown {
		kind = new(string(k))
	}
	return string(r), kind, nil
}

func mediaType(content io.ReaderAt, size int64, head []byte, name, created string) (string, error) {
	t, err := route.MediaType(content, size, head, name, created)
	if err != nil {
		return "", fmt.Errorf("items: type the content: %w", err)
	}
	if t == octetStream {
		return created, nil
	}
	return t, nil
}

// PendingReclaimer returns the pending blobs' reclaimer over the service's
// store, which go-database's sweeper runs: it reclaims a blob row left
// pending since more than staleAge ago.
func (s *Service) PendingReclaimer(staleAge time.Duration) *PendingReclaimer {
	return &PendingReclaimer{store: s.store, staleAge: staleAge}
}

// PendingReclaimer is the pending blobs' reclaimer, a go-database
// sweep.Reclaimer, which it satisfies structurally: each pass removes the
// blob rows a create left pending, and their objects, once they are stale.
type PendingReclaimer struct {
	store    *store
	staleAge time.Duration
}

// Pass reclaims at most budget blob rows left pending since more than the
// stale age ago, by the database's clock, that no item names, the stalest
// first, each in a transaction of its own: it locks the row, skipping one
// a create holds, deletes its object at sha256/<hex>, a missing object
// included, while it holds the lock, and then deletes the row. A create
// that touches the row meanwhile waits, then finds no row and starts
// over; one that touched it first has made it fresh, and the pass skips
// it. A failed object delete leaves the row for a later pass and ends
// this one with the error. Pass reports more when it reclaimed budget
// rows, so a further pass may find more.
func (r *PendingReclaimer) Pass(ctx context.Context, budget int) (more bool, err error) {
	return reclaimUpTo(ctx, budget, func(ctx context.Context) (bool, error) {
		return r.store.reclaimStale(ctx, r.staleAge)
	})
}

// OrphanReclaimer returns the orphaned blobs' reclaimer over the service's
// store, which go-database's sweeper runs: it reclaims available content
// that no item has named since more than staleAge ago.
func (s *Service) OrphanReclaimer(staleAge time.Duration) *OrphanReclaimer {
	return &OrphanReclaimer{store: s.store, staleAge: staleAge}
}

// OrphanReclaimer is the orphaned blobs' reclaimer, a go-database
// sweep.Reclaimer, which it satisfies structurally: each pass removes the
// available blobs no item names, once they are stale, with their objects
// and the content-keyed records only they lead to.
type OrphanReclaimer struct {
	store    *store
	staleAge time.Duration
}

// Pass reclaims at most budget available blob rows that no item names and
// that have not moved since more than the stale age ago, by the database's
// clock, the stalest first, each in a transaction of its own: it locks the
// row, skipping one a create holds, deletes its object at sha256/<hex>, a
// missing object included, while it holds the lock, then deletes the
// content's source occurrences and their sources, the chunks no remaining
// source names, the embeddings no remaining chunk names, the content's
// ingest records, and the row. A create that touches the row meanwhile
// waits, then finds no row and starts over, writing the object again; one
// that touched it first has made it fresh, and the pass skips it. A failed
// object delete leaves the row for a later pass and ends this one with the
// error. Pass reports more when it reclaimed budget rows, so a further pass
// may find more.
func (r *OrphanReclaimer) Pass(ctx context.Context, budget int) (more bool, err error) {
	return reclaimUpTo(ctx, budget, func(ctx context.Context) (bool, error) {
		return r.store.reclaimOrphaned(ctx, r.staleAge)
	})
}
