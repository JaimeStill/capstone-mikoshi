package search

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
)

//go:embed statements/*.sql
var files embed.FS

const nearestPrefix = "nearest_space_"

type store struct {
	db          *data.Database
	stmts       *query.Statements
	active      query.Rows[Space]
	spaces      query.Rows[int]
	settings    query.Statement
	lexical     query.Rows[string]
	nearest     map[int]query.Rows[string]
	occurrences query.Rows[occurrenceRow]
}

type occurrenceRow struct {
	TextSHA256       string `json:"text_sha256"`
	Text             string `json:"text"`
	InputSHA256      string `json:"input_sha256"`
	Kind             string `json:"kind"`
	SourceTextSHA256 string `json:"source_text_sha256"`
	Chunker          int    `json:"chunker"`
	ChunkIndex       int    `json:"chunk_index"`
	SpanStart        int    `json:"span_start"`
	SpanEnd          int    `json:"span_end"`
}

func newStore(db *data.Database) *store {
	stmts := db.Catalog.MustCompile(files, "statements", db.Dialect())
	s := &store{
		db:          db,
		stmts:       stmts,
		active:      stmts.Statement("active_space").Scan(query.Scanner[Space]()),
		spaces:      stmts.Statement("spaces").Scan(query.Scalar[int]),
		settings:    stmts.Statement("scan_settings"),
		lexical:     stmts.Statement("lexical").Scan(query.Scalar[string]),
		nearest:     map[int]query.Rows[string]{},
		occurrences: stmts.Statement("occurrences").Scan(query.Scanner[occurrenceRow]()),
	}
	for _, st := range stmts.Statements() {
		suffix, ok := strings.CutPrefix(st.Name(), nearestPrefix)
		if !ok {
			continue
		}
		id, err := strconv.Atoi(suffix)
		if err != nil {
			panic(fmt.Sprintf("search: statement %s does not name a space by its id", st.Name()))
		}
		s.nearest[id] = st.Scan(query.Scalar[string])
	}
	db.Register("search", stmts, s)
	return s
}

// Verify prepares every statement against the live schema over sess and
// checks that each registered embedding space has a nearest-neighbour
// statement of its own, making the store a query.Verifier.
func (s *store) Verify(ctx context.Context, sess sqlate.Session) error {
	if err := query.Verify(ctx, sess, s.stmts); err != nil {
		return err
	}
	ids, err := s.spaces.All(ctx, sess, nil)
	if err != nil {
		return fmt.Errorf("search: read the registered spaces: %w", err)
	}
	var errs []error
	for _, id := range ids {
		if _, ok := s.nearest[id]; !ok {
			errs = append(errs, fmt.Errorf("search: embedding space %d has no nearest-neighbour statement, %s%d", id, nearestPrefix, id))
		}
	}
	return errors.Join(errs...)
}

func (s *store) space(ctx context.Context, sess sqlate.Session) (Space, error) {
	sp, err := s.active.One(ctx, sess, nil)
	if errors.Is(err, sql.ErrNoRows) {
		return Space{}, ErrNoActiveSpace
	}
	return sp, err
}

type scope struct {
	items []string
	kinds []string
}

func (sc scope) args() query.Args {
	return query.Args{"items": sc.items, "kinds": sc.kinds}
}

func (s *store) rankLexical(ctx context.Context, tx *sqlate.Tx, sc scope, text string, candidates int) ([]string, error) {
	return s.lexical.All(ctx, tx, sc.args().With("query", text).With("candidates", candidates))
}

func (s *store) rankSemantic(ctx context.Context, tx *sqlate.Tx, sc scope, sp Space, vector []float32, policy Options) ([]string, error) {
	nearest, ok := s.nearest[sp.ID]
	if !ok {
		return nil, fmt.Errorf("search: the active space %d has no nearest-neighbour statement", sp.ID)
	}
	settings := query.Args{"ef_search": strconv.Itoa(policy.EFSearch), "iterative_scan": policy.IterativeScan}
	if _, err := s.settings.Exec(ctx, tx, settings); err != nil {
		return nil, err
	}
	return nearest.All(ctx, tx, sc.args().With("vector", vectorLiteral(vector)).With("candidates", policy.Candidates))
}

func (s *store) occurrencesOf(ctx context.Context, tx *sqlate.Tx, sc scope, texts []string) ([]occurrenceRow, error) {
	return s.occurrences.All(ctx, tx, sc.args().With("texts", texts))
}

func vectorLiteral(v []float32) string {
	b := make([]byte, 0, len(v)*12+2)
	b = append(b, '[')
	for i, f := range v {
		if i > 0 {
			b = append(b, ',')
		}
		b = strconv.AppendFloat(b, float64(f), 'g', -1, 32)
	}
	return string(append(b, ']'))
}

func finite(v []float32) bool {
	for _, f := range v {
		if math.IsNaN(float64(f)) || math.IsInf(float64(f), 0) {
			return false
		}
	}
	return true
}
