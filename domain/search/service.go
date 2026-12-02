package search

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"slices"
	"strings"
	"uuid"

	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
)

// Options is the search policy the service is built with: RRFK, the
// reciprocal rank fusion constant; Candidates, the most texts each
// ranking contributes to the fusion; EFSearch and IterativeScan,
// pgvector's hnsw.ef_search and hnsw.iterative_scan for the
// nearest-neighbour ranking; and DefaultSize and MaxSize, the hits a
// search returns when it asks for none and the most it may ask for.
type Options struct {
	RRFK          int
	Candidates    int
	EFSearch      int
	IterativeScan string
	DefaultSize   int
	MaxSize       int
}

// Embedder embeds a query's text, as given, in one vector. An error that
// is a net.Error or matches context.DeadlineExceeded says the endpoint
// was not reached or did not answer in time; any other, that it answered
// with an error.
type Embedder interface {
	Embed(ctx context.Context, text string) ([]float32, error)
}

// Service is the search domain service: hybrid search over the chunks of
// the items a context covers, and the active space a query is embedded
// in.
type Service struct {
	store    *store
	scope    *items.Service
	embedder Embedder
	logger   *slog.Logger
	policy   Options
}

// New constructs the service over the database the domains share, the
// items service it resolves a context's covered items through, the
// embedder a query is embedded through, nil when no embedding endpoint is
// configured, the logger a lexical-only search is logged to, and its
// policy. Construction compiles and binds the statements, mapping each
// nearest-neighbour statement to the space its name carries, and
// performs no I/O.
func New(db *data.Database, scope *items.Service, embedder Embedder, logger *slog.Logger, policy Options) *Service {
	return &Service{store: newStore(db), scope: scope, embedder: embedder, logger: logger, policy: policy}
}

// Space returns the active embedding space: the space a query vector
// must be embedded in, its dimensions, and the prefix its text takes. No
// active space is ErrNoActiveSpace.
func (s *Service) Space(ctx context.Context) (Space, error) {
	return s.store.space(ctx, s.store.db)
}

var itemFields = []string{"type", "kind", "route", "duration", "created_at"}

const sourceField = "source"

// Search searches the chunks of the items the request's context covers,
// the set the items service's covered read pages, narrowed by the item
// filters, through those items' content's sources of the kinds the source
// filter allows, and returns the request's size of hits, best first. The
// scope is a set of content SHA-256s, so a chunk only an out-of-scope
// item leads to is never read.
//
// The semantic ranking resolves the active space and embeds its query
// prefix and the query through the embedder, before the rankings run.
// When it cannot, the search ranks lexically only, logs why, and the
// result's Reason says which: no embedder, no active space, an endpoint
// not reached or not answering in time, an error answer or a vector
// holding a NaN or an infinity, or a vector whose length is not the
// space's dimensions.
//
// Both rankings run in one read-only transaction. The lexical ranking
// reads the in-scope chunk texts matching the query, by their full-text
// rank. The semantic ranking reads the in-scope chunk texts whose
// embedding in the space the query was embedded in is nearest the query's
// vector, through the space's nearest-neighbour statement and index under
// the policy's ef_search and iterative scan, re-sorted by exact distance;
// a chunk whose embedding holds an error ranks lexically only. The
// rankings, each at most the policy's candidates, are fused by [Fuse],
// and each hit carries its text and its in-scope occurrences.
//
// A malformed context id, an empty query, a size below 0 or above the
// policy's maximum, and a filter the search does not take or a value its
// field does not read are ErrValidation. An unknown context is
// ErrContextNotFound. A failure of the read-only transaction, its
// opening, a ranking, or the read of the hits' occurrences, is
// ErrRankingFailed wrapping the cause, unless ctx ended, when it is ctx's
// error.
func (s *Service) Search(ctx context.Context, r Request) (Result, error) {
	size, err := s.size(r.Size)
	if err != nil {
		return Result{}, err
	}
	if _, err := uuid.Parse(r.Context); err != nil {
		return Result{}, fmt.Errorf("%w: context id must be a UUID", ErrValidation)
	}
	if strings.TrimSpace(r.Query) == "" {
		return Result{}, fmt.Errorf("%w: query must not be empty", ErrValidation)
	}
	narrowing, kinds, err := split(r.Filters)
	if err != nil {
		return Result{}, err
	}
	covered, err := s.scope.Scope(ctx, r.Context, narrowing)
	switch {
	case errors.Is(err, items.ErrContextNotFound):
		return Result{}, fmt.Errorf("%w: %s", ErrContextNotFound, r.Context)
	case errors.Is(err, items.ErrValidation):
		return Result{}, fmt.Errorf("%w: %w", ErrValidation, err)
	case err != nil:
		return Result{}, err
	}
	owners := map[string][]string{}
	sc := scope{items: []string{}, kinds: kinds}
	for _, item := range covered {
		if _, ok := owners[item.SHA256]; !ok {
			sc.items = append(sc.items, item.SHA256)
		}
		owners[item.SHA256] = append(owners[item.SHA256], item.ID)
	}
	sp, vector, reason, err := s.embed(ctx, r.Query)
	if err != nil {
		return Result{}, err
	}

	result, err := s.store.db.Transact(ctx, func(tx *sqlate.Tx) (Result, error) {
		lexical, err := s.store.rankLexical(ctx, tx, sc, r.Query, s.policy.Candidates)
		if err != nil {
			return Result{}, err
		}
		var semantic []string
		if vector != nil {
			if semantic, err = s.store.rankSemantic(ctx, tx, sc, sp, vector, s.policy); err != nil {
				return Result{}, err
			}
		}
		hits := Fuse(s.policy.RRFK, size, lexical, semantic)
		if err := s.attach(ctx, tx, sc, owners, hits); err != nil {
			return Result{}, err
		}
		return Result{Hits: hits, Reason: reason}, nil
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	switch {
	case err != nil && ctx.Err() != nil:
		return Result{}, ctx.Err()
	case err != nil:
		return Result{}, fmt.Errorf("%w: %w", ErrRankingFailed, err)
	}
	return result, nil
}

func (s *Service) size(n int) (int, error) {
	switch {
	case n == 0:
		return s.policy.DefaultSize, nil
	case n < 0 || n > s.policy.MaxSize:
		return 0, fmt.Errorf("%w: size must be between 1 and %d", ErrValidation, s.policy.MaxSize)
	}
	return n, nil
}

func split(filters []query.Filter) ([]query.Filter, []string, error) {
	var narrowing []query.Filter
	kinds := SourceKinds()
	for i, f := range filters {
		switch {
		case f.Field == sourceField:
			allowed, err := sourceKinds(f)
			if err != nil {
				return nil, nil, fmt.Errorf("%w: filter[%d]: %w", ErrValidation, i, err)
			}
			kinds = slices.DeleteFunc(kinds, func(k string) bool { return !slices.Contains(allowed, k) })
		case slices.Contains(itemFields, f.Field):
			narrowing = append(narrowing, f)
		default:
			return nil, nil, fmt.Errorf("%w: filter[%d]: field %q is not one of %s, or %s", ErrValidation, i, f.Field, strings.Join(itemFields, ", "), sourceField)
		}
	}
	return narrowing, kinds, nil
}

func sourceKinds(f query.Filter) ([]string, error) {
	var values []any
	switch f.Op {
	case query.OpEq, query.OpNe:
		values = []any{f.Value}
	case query.OpIn:
		list, ok := f.Value.([]any)
		if !ok || len(list) == 0 {
			return nil, fmt.Errorf("op %q takes a non-empty list of source kinds", f.Op)
		}
		values = list
	default:
		return nil, fmt.Errorf("the source filter takes eq, ne, or in, not %q", f.Op)
	}
	named := make([]string, 0, len(values))
	for _, v := range values {
		kind, ok := v.(string)
		if !ok || !slices.Contains(SourceKinds(), kind) {
			return nil, fmt.Errorf("source %v is not one of %s", v, strings.Join(SourceKinds(), ", "))
		}
		named = append(named, kind)
	}
	if f.Op == query.OpNe {
		return slices.DeleteFunc(SourceKinds(), func(k string) bool { return slices.Contains(named, k) }), nil
	}
	return named, nil
}

func (s *Service) embed(ctx context.Context, text string) (Space, []float32, Reason, error) {
	if s.embedder == nil {
		s.logger.DebugContext(ctx, "search ranked lexically only", "reason", ReasonNoEndpoint)
		return Space{}, nil, ReasonNoEndpoint, nil
	}
	sp, err := s.store.space(ctx, s.store.db)
	if errors.Is(err, ErrNoActiveSpace) {
		s.logger.WarnContext(ctx, "search ranked lexically only", "reason", ReasonNoActiveSpace)
		return Space{}, nil, ReasonNoActiveSpace, nil
	}
	if err != nil {
		return Space{}, nil, "", err
	}
	vector, err := s.embedder.Embed(ctx, sp.QueryPrefix+text)
	if err != nil && ctx.Err() != nil {
		return Space{}, nil, "", ctx.Err()
	}
	reason := ReasonEndpointError
	var netErr net.Error
	switch {
	case err == nil && len(vector) != sp.Dimensions:
		reason = ReasonDimensionMismatch
		err = fmt.Errorf("vector has %d dimensions, not the active space %d's %d", len(vector), sp.ID, sp.Dimensions)
	case err == nil && !finite(vector):
		err = errors.New("vector holds a NaN or an infinity")
	case err == nil:
		return sp, vector, "", nil
	case errors.As(err, &netErr) || errors.Is(err, context.DeadlineExceeded):
		reason = ReasonEndpointUnreachable
	}
	s.logger.WarnContext(ctx, "search ranked lexically only", "reason", reason, "space", sp.ID, "error", err)
	return Space{}, nil, reason, nil
}

func (s *Service) attach(ctx context.Context, tx *sqlate.Tx, sc scope, owners map[string][]string, hits []Hit) error {
	if len(hits) == 0 {
		return nil
	}
	texts := make([]string, len(hits))
	at := make(map[string]*Hit, len(hits))
	for i := range hits {
		texts[i] = hits[i].TextSHA256
		at[texts[i]] = &hits[i]
	}
	rows, err := s.store.occurrencesOf(ctx, tx, sc, texts)
	if err != nil {
		return err
	}
	for _, row := range rows {
		h := at[row.TextSHA256]
		h.Text = row.Text
		for _, id := range owners[row.InputSHA256] {
			h.Occurrences = append(h.Occurrences, Occurrence{
				ItemID: id,
				Source: row.Kind,
				Chunk:  ChunkKey{SourceTextSHA256: row.SourceTextSHA256, Chunker: row.Chunker, Index: row.ChunkIndex},
				Span:   Span{Start: row.SpanStart, End: row.SpanEnd},
			})
		}
	}
	for i := range hits {
		slices.SortFunc(hits[i].Occurrences, func(a, b Occurrence) int {
			return cmp.Or(
				strings.Compare(a.ItemID, b.ItemID),
				strings.Compare(a.Source, b.Source),
				strings.Compare(a.Chunk.SourceTextSHA256, b.Chunk.SourceTextSHA256),
				cmp.Compare(a.Chunk.Chunker, b.Chunk.Chunker),
				cmp.Compare(a.Chunk.Index, b.Chunk.Index),
			)
		})
	}
	return nil
}
