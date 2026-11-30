package items

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-storage"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
)

const (
	blobPrefix   = "sha256/"
	blobAttempts = 3

	constraintBlobKey    = "pk_blob"
	constraintItemUpload = "uq_item_upload"
	constraintItemFile   = "uq_item_file"
)

type blobStatus string

const blobAvailable blobStatus = "available"

type blobRow struct {
	SHA256 string     `json:"sha256"`
	Size   int64      `json:"size"`
	Status blobStatus `json:"status"`
}

func blobKey(digest string) string {
	return blobPrefix + digest
}

type claim struct {
	item    Item
	matched bool
	write   bool
}

func (s *store) createOver(ctx context.Context, n newItem, content io.ReaderAt) (Item, bool, error) {
	for range blobAttempts {
		item, matched, err := s.attempt(ctx, n, content)
		if errors.Is(err, errBlobRaced) {
			continue
		}
		return item, matched, err
	}
	return Item{}, false, errBlobContended
}

func (s *store) attempt(ctx context.Context, n newItem, content io.ReaderAt) (Item, bool, error) {
	args := query.Args{"sha256": n.SHA256, "size": n.Size}
	c, err := s.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (claim, error) {
		b, _, err := s.touchBlob.One(ctx, tx, args)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			if _, err := s.createBlob.Exec(ctx, tx, args); err != nil {
				return claim{}, err
			}
			return claim{write: true}, nil
		case err != nil:
			return claim{}, err
		case b.Status != blobAvailable:
			return claim{write: true}, nil
		}
		item, matched, err := s.insert(ctx, tx, q, n)
		return claim{item: item, matched: matched}, err
	}), nil)
	if err != nil {
		return s.settle(ctx, n, err)
	}
	if !c.write {
		return c.item, c.matched, nil
	}

	body := io.NewSectionReader(content, 0, n.Size)
	if _, err := s.objects.Put(ctx, blobKey(n.SHA256), body, storage.PutOptions{Size: n.Size}); err != nil {
		return Item{}, false, err
	}

	c, err = s.db.Transact(ctx, s.events.Emit(ctx, func(tx *sqlate.Tx, q *event.Queue) (claim, error) {
		marked, err := s.markBlob.Exec(ctx, tx, args)
		if err != nil {
			return claim{}, err
		}
		if marked == 0 {
			return claim{}, errBlobRaced
		}
		item, matched, err := s.insert(ctx, tx, q, n)
		return claim{item: item, matched: matched}, err
	}), nil)
	if err != nil {
		return s.settle(ctx, n, err)
	}
	return c.item, c.matched, nil
}

func (s *store) settle(ctx context.Context, n newItem, err error) (Item, bool, error) {
	if c, ok := errors.AsType[*sqlate.ConstraintError](err); ok {
		switch c.Constraint {
		case constraintItemUpload:
			item, err := s.byUpload(ctx, n.UploadID)
			return item, false, err
		case constraintItemFile:
			item, err := s.byUpload(ctx, n.UploadID)
			if !errors.Is(err, sql.ErrNoRows) {
				return item, false, err
			}
			item, err = s.byFile(ctx, s.db, n)
			return item, err == nil, err
		case constraintBlobKey:
			return Item{}, false, errBlobRaced
		case constraintReferenceContext:
			return Item{}, false, fmt.Errorf("%w: %s", ErrContextNotFound, n.origin.ContextID)
		}
	}
	return Item{}, false, err
}

func (s *store) hold(ctx context.Context, tx *sqlate.Tx, digest string) (bool, error) {
	b, _, err := s.touchBlob.One(ctx, tx, query.Args{"sha256": digest})
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return b.Status == blobAvailable, nil
}

func (s *store) open(ctx context.Context, digest string) (io.ReadCloser, error) {
	b, err := s.objects.Get(ctx, blobKey(digest), storage.GetOptions{})
	if err != nil {
		return nil, err
	}
	return b.Body, nil
}

func reclaimUpTo(ctx context.Context, budget int, reclaim func(context.Context) (bool, error)) (more bool, err error) {
	for range budget {
		reclaimed, err := reclaim(ctx)
		if err != nil || !reclaimed {
			return false, err
		}
	}
	return true, nil
}

func (s *store) reclaimStale(ctx context.Context, staleAge time.Duration) (bool, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (bool, error) {
		digest, err := s.claimStale.One(ctx, tx, query.Args{"stale_age": staleAge})
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		if err := s.objects.Delete(ctx, blobKey(digest)); err != nil {
			return false, err
		}
		if _, err := s.reclaimBlob.Exec(ctx, tx, query.Args{"sha256": digest}); err != nil {
			return false, err
		}
		return true, nil
	}, nil)
}

func (s *store) reclaimOrphaned(ctx context.Context, staleAge time.Duration) (bool, error) {
	return s.db.Transact(ctx, func(tx *sqlate.Tx) (bool, error) {
		digest, err := s.claimOrphan.One(ctx, tx, query.Args{"stale_age": staleAge})
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		if err := s.objects.Delete(ctx, blobKey(digest)); err != nil {
			return false, err
		}
		args := query.Args{"sha256": digest}
		texts, err := s.sourceTexts.All(ctx, tx, args)
		if err != nil {
			return false, err
		}
		if _, err := s.deleteOccurs.Exec(ctx, tx, args); err != nil {
			return false, err
		}
		if len(texts) > 0 {
			if err := s.dropChunks(ctx, tx, texts); err != nil {
				return false, err
			}
		}
		if _, err := s.deleteIngests.Exec(ctx, tx, args); err != nil {
			return false, err
		}
		if _, err := s.dropOrphan.Exec(ctx, tx, args); err != nil {
			return false, err
		}
		return true, nil
	}, nil)
}

func (s *store) dropChunks(ctx context.Context, tx *sqlate.Tx, texts []string) error {
	chunkTexts, err := s.orphanChunks.All(ctx, tx, query.Args{"texts": texts})
	if err != nil {
		return err
	}
	if _, err := s.deleteChunks.Exec(ctx, tx, query.Args{"texts": texts}); err != nil {
		return err
	}
	if len(chunkTexts) == 0 {
		return nil
	}
	_, err = s.deleteEmbeds.Exec(ctx, tx, query.Args{"texts": chunkTexts})
	return err
}
