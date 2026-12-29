package ingest

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"time"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/docinfer"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
)

//go:embed statements/*.sql
var files embed.FS

type store struct {
	db            *data.Database
	stmts         *query.Statements
	findRows      query.Rows[Record]
	lockRows      query.Rows[Record]
	spaceRows     query.Rows[spaceRow]
	chunkerRows   query.Rows[int]
	headerRows    query.Rows[headerRow]
	uploadRows    query.Rows[string]
	create        query.Statement
	keepUpload    query.Statement
	dropUpload    query.Statement
	register      query.Statement
	start         query.Statement
	advance       query.Statement
	end           query.Statement
	occurrences   query.Statement
	sources       query.Statement
	chunks        query.Statement
	embeddings    query.Statement
	recordHeader  query.Statement
	measured      query.Statement
	recordCreated query.Statement
	retryRecord   query.Statement
	followAgain   query.Statement
	resubmit      query.Statement
	openRun       query.Statement
	queueRun      query.Statement
	startRun      query.Statement
	endRun        query.Statement
	runRows       query.Rows[Run]
}

type headerRow struct {
	Digest string `json:"digest"`
	Chunks int    `json:"chunks"`
}

type spaceRow struct {
	ID          int    `json:"id"`
	Capability  string `json:"capability"`
	ServedModel string `json:"served_model"`
	Settings    string `json:"settings"`
	Dimensions  int    `json:"dimensions"`
}

func newStore(db *data.Database) *store {
	stmts := db.Catalog.MustCompile(files, "statements", db.Dialect())
	s := &store{
		db:            db,
		stmts:         stmts,
		findRows:      stmts.Statement("find").Scan(query.Scanner[Record]()),
		lockRows:      stmts.Statement("lock").Scan(query.Scanner[Record]()),
		spaceRows:     stmts.Statement("spaces").Scan(query.Scanner[spaceRow]()),
		chunkerRows:   stmts.Statement("find_chunker").Scan(query.Scalar[int]),
		headerRows:    stmts.Statement("list_batches").Scan(query.Scanner[headerRow]()),
		uploadRows:    stmts.Statement("find_upload").Scan(query.Scalar[string]),
		create:        stmts.Statement("create"),
		keepUpload:    stmts.Statement("keep_upload"),
		dropUpload:    stmts.Statement("drop_upload"),
		register:      stmts.Statement("register_chunker"),
		start:         stmts.Statement("start"),
		advance:       stmts.Statement("advance"),
		end:           stmts.Statement("end"),
		occurrences:   stmts.Statement("write_occurrences"),
		sources:       stmts.Statement("write_sources"),
		chunks:        stmts.Statement("write_chunks"),
		embeddings:    stmts.Statement("write_embeddings"),
		recordHeader:  stmts.Statement("record_batch"),
		measured:      stmts.Statement("measure"),
		recordCreated: stmts.Statement("record_stream"),
		retryRecord:   stmts.Statement("retry"),
		followAgain:   stmts.Statement("follow_again"),
		resubmit:      stmts.Statement("resubmit"),
		openRun:       stmts.Statement("open_run"),
		queueRun:      stmts.Statement("queue_run"),
		startRun:      stmts.Statement("start_run"),
		endRun:        stmts.Statement("end_run"),
		runRows:       stmts.Statement("runs").Scan(query.Scanner[Run]()),
	}
	db.Register("ingest", stmts, s)
	return s
}

// Verify prepares every statement against the live schema over sess,
// making the store a query.Verifier.
func (s *store) Verify(ctx context.Context, sess sqlate.Session) error {
	return query.Verify(ctx, sess, s.stmts)
}

func (s *store) find(ctx context.Context, tx *sqlate.Tx, sha256, profile string) (Record, error) {
	return s.findRows.One(ctx, tx, query.Args{"sha256": sha256, "profile": profile})
}

func (s *store) lock(ctx context.Context, tx *sqlate.Tx, f Follow) (Record, bool, error) {
	r, err := s.lockRows.One(ctx, tx, f.args())
	if errors.Is(err, sql.ErrNoRows) {
		return Record{}, false, nil
	}
	return r, err == nil, err
}

func (s *store) record(ctx context.Context, tx *sqlate.Tx, r Record) error {
	if _, err := s.create.Exec(ctx, tx, recordArgs(r)); err != nil {
		return err
	}
	if _, err := s.openRun.Exec(ctx, tx, query.Args{"sha256": r.SHA256, "profile": r.Profile}); err != nil {
		return err
	}
	return s.settle(ctx, tx, r)
}

func (s *store) resubmitted(ctx context.Context, tx *sqlate.Tx, r Record) error {
	if _, err := s.resubmit.Exec(ctx, tx, recordArgs(r)); err != nil {
		return err
	}
	return s.settle(ctx, tx, r)
}

func recordArgs(r Record) query.Args {
	args := query.Args{"sha256": r.SHA256, "profile": r.Profile, "state": string(r.State), "job_id": nil, "error": nil}
	if r.JobID != nil {
		args["job_id"] = *r.JobID
	}
	if r.Error != nil {
		args["error"] = *r.Error
	}
	return args
}

func (s *store) settle(ctx context.Context, tx *sqlate.Tx, r Record) error {
	f := Follow{SHA256: r.SHA256, Profile: r.Profile}
	var err error
	if r.JobID != nil {
		f.Job = *r.JobID
		err = s.runQueued(ctx, tx, f)
	} else {
		err = s.runEnded(ctx, tx, f, r.State, r.Error, nil)
	}
	if err != nil {
		return err
	}
	_, err = s.dropUpload.Exec(ctx, tx, query.Args{"sha256": r.SHA256, "profile": r.Profile})
	return err
}

func (s *store) upload(ctx context.Context, tx *sqlate.Tx, sha256, profile string) (string, error) {
	return s.uploadRows.One(ctx, tx, query.Args{"sha256": sha256, "profile": profile})
}

func (s *store) keep(ctx context.Context, sha256, profile, upload string) error {
	_, err := s.keepUpload.Exec(ctx, s.db, query.Args{"sha256": sha256, "profile": profile, "upload_id": upload})
	return err
}

func (f Follow) args() query.Args {
	return query.Args{"sha256": f.SHA256, "profile": f.Profile}
}

func (s *store) space(ctx context.Context, tx *sqlate.Tx, p docinfer.Profile) (int, bool, error) {
	spaces, err := s.spaceRows.All(ctx, tx, query.Args{})
	if err != nil {
		return 0, false, err
	}
	want, err := settings(p.Embeddings.Settings)
	if err != nil {
		return 0, false, nil
	}
	for _, sp := range spaces {
		got, err := settings(sp.Settings)
		if err != nil {
			return 0, false, fmt.Errorf("ingest: space %d's settings: %w", sp.ID, err)
		}
		if sp.Capability == string(p.Embeddings.Capability) && sp.ServedModel == p.Embeddings.Model &&
			sp.Dimensions == p.Dimensions && reflect.DeepEqual(got, want) {
			return sp.ID, true, nil
		}
	}
	return 0, false, nil
}

func settings(s string) (any, error) {
	var v any
	err := json.Unmarshal([]byte(s), &v)
	return v, err
}

func (s *store) chunker(ctx context.Context, tx *sqlate.Tx, splitter string) (int, error) {
	var identity struct {
		Model string `json:"model"`
	}
	if err := json.Unmarshal([]byte(splitter), &identity); err != nil || identity.Model == "" {
		return 0, event.Permanent(fmt.Errorf("ingest: chunker settings %q name no model", splitter))
	}
	args := query.Args{"model": identity.Model, "settings": splitter}
	if _, err := s.register.Exec(ctx, tx, args); err != nil {
		return 0, err
	}
	return s.chunkerRows.One(ctx, tx, args)
}

func (s *store) started(ctx context.Context, tx *sqlate.Tx, f Follow, space, chunker int, seq uint64) error {
	_, err := s.start.Exec(ctx, tx, f.args().With("space", space).With("chunker", chunker).With("cursor", int64(seq)))
	return err
}

func (s *store) recordStream(ctx context.Context, tx *sqlate.Tx, f Follow, created time.Time) error {
	_, err := s.recordCreated.Exec(ctx, tx, f.args().With("created", created))
	return err
}

func (s *store) retry(ctx context.Context, tx *sqlate.Tx, f Follow) error {
	if _, err := s.retryRecord.Exec(ctx, tx, f.args()); err != nil {
		return err
	}
	_, err := s.openRun.Exec(ctx, tx, f.args())
	return err
}

func (s *store) followedAgain(ctx context.Context, tx *sqlate.Tx, f Follow) error {
	if _, err := s.followAgain.Exec(ctx, tx, f.args()); err != nil {
		return err
	}
	return s.runQueued(ctx, tx, f)
}

func (s *store) moveCursor(ctx context.Context, tx *sqlate.Tx, f Follow, seq uint64) error {
	_, err := s.advance.Exec(ctx, tx, f.args().With("cursor", int64(seq)))
	return err
}

func (s *store) ended(ctx context.Context, tx *sqlate.Tx, f Follow, outcome State, reason string, seq uint64, processed *time.Time) error {
	args := f.args().With("state", string(outcome)).With("error", optional(nullable(reason))).With("cursor", int64(seq))
	if _, err := s.end.Exec(ctx, tx, args); err != nil {
		return err
	}
	return s.runEnded(ctx, tx, f, outcome, nullable(reason), processed)
}

func optional[T any](v *T) any {
	if v == nil {
		return nil
	}
	return *v
}

func (s *store) runQueued(ctx context.Context, tx *sqlate.Tx, f Follow) error {
	_, err := s.queueRun.Exec(ctx, tx, f.args().With("job_id", f.Job))
	return err
}

func (s *store) runStarted(ctx context.Context, tx *sqlate.Tx, f Follow, at *time.Time, attempt int) error {
	_, err := s.startRun.Exec(ctx, tx, f.args().With("started_at", optional(at)).With("attempt", attempt))
	return err
}

func (s *store) runEnded(ctx context.Context, tx *sqlate.Tx, f Follow, outcome State, reason *string, processed *time.Time) error {
	_, err := s.endRun.Exec(ctx, tx, f.args().With("outcome", string(outcome)).
		With("error", optional(reason)).With("processed_at", optional(processed)))
	return err
}

func (s *store) runs(ctx context.Context, tx *sqlate.Tx, sha256, profile string) ([]Run, error) {
	return s.runRows.All(ctx, tx, query.Args{"sha256": sha256, "profile": profile})
}

func (s *store) writeBatch(ctx context.Context, tx *sqlate.Tx, f Follow, space, chunker int, b docinfer.Batch) error {
	occurrences, err := occurrenceArgs(b)
	if err != nil {
		return err
	}
	sourceArgs, texts, err := sourcesArgs(b)
	if err != nil {
		return err
	}
	chunkArgs, err := chunksArgs(b, texts)
	if err != nil {
		return err
	}
	embeddingArgs, err := embeddingsArgs(b)
	if err != nil {
		return err
	}
	if _, err := s.occurrences.Exec(ctx, tx, occurrences.With("sha256", f.SHA256)); err != nil {
		return err
	}
	if _, err := s.sources.Exec(ctx, tx, sourceArgs.With("sha256", f.SHA256)); err != nil {
		return err
	}
	if _, err := s.chunks.Exec(ctx, tx, chunkArgs.With("chunker", chunker)); err != nil {
		return err
	}
	_, err = s.embeddings.Exec(ctx, tx, embeddingArgs.With("space", space))
	return err
}

func (s *store) header(ctx context.Context, tx *sqlate.Tx, f Follow, seq uint64, digest string, chunks int) error {
	_, err := s.recordHeader.Exec(ctx, tx, f.args().With("job_id", f.Job).With("sequence", int64(seq)).
		With("digest", digest).With("chunks", chunks))
	return err
}

func (s *store) tally(ctx context.Context, tx *sqlate.Tx, f Follow) (client.Manifest, error) {
	rows, err := s.headerRows.All(ctx, tx, f.args().With("job_id", f.Job))
	if err != nil {
		return client.Manifest{}, err
	}
	var t client.Tally
	for _, r := range rows {
		t.Add(r.Digest, r.Chunks)
	}
	return t.Manifest(), nil
}

func (s *store) measure(ctx context.Context, tx *sqlate.Tx, f Follow, seconds float64, seq uint64) error {
	_, err := s.measured.Exec(ctx, tx, f.args().With("duration", seconds).With("cursor", int64(seq)))
	return err
}

func occurrenceArgs(b docinfer.Batch) (query.Args, error) {
	n := len(b.Parts)
	ids, sums, types, parents, wheres := make([]string, n), make([]string, n), make([]string, n), make([]*string, n), make([]*string, n)
	depths := make([]int32, n)
	for i, p := range b.Parts {
		contentType, err := json.Marshal(p.ContentType)
		if err != nil {
			return nil, fmt.Errorf("ingest: part %s's content type: %w", p.ID, err)
		}
		ids[i], sums[i], types[i], depths[i] = p.ID, p.SHA256, string(contentType), int32(p.Depth)
		parents[i], wheres[i] = nullable(p.Parent), nullable(p.Where)
	}
	return query.Args{
		"part_ids": ids, "part_sha256s": sums, "content_types": types,
		"parents": parents, "depths": depths, "wheres": wheres,
	}, nil
}

func sourcesArgs(b docinfer.Batch) (query.Args, []string, error) {
	n := len(b.Sources)
	parts, kinds, texts := make([]string, n), make([]string, n), make([]string, n)
	names, versions, configs := make([]*string, n), make([]*string, n), make([]*string, n)
	for i, src := range b.Sources {
		if src.Part < 0 || src.Part >= len(b.Parts) {
			return nil, nil, fmt.Errorf("ingest: source %d names part %d of %d", i, src.Part, len(b.Parts))
		}
		text := src.SHA256
		if text == "" && src.Output != nil {
			text = src.Output.SHA256
		}
		if text == "" {
			return nil, nil, fmt.Errorf("ingest: source %d carries no text SHA-256", i)
		}
		parts[i], kinds[i], texts[i] = b.Parts[src.Part].ID, src.Kind, text
		if st := src.Stage; st != nil && st.Name != "" {
			names[i], versions[i], configs[i] = &st.Name, &st.Version, &st.Config
		}
	}
	return query.Args{
		"part_ids": parts, "kinds": kinds, "text_sha256s": texts,
		"stage_names": names, "stage_versions": versions, "stage_configs": configs,
	}, texts, nil
}

func chunksArgs(b docinfer.Batch, sourceTexts []string) (query.Args, error) {
	n := len(b.Chunks)
	sources, texts, sums := make([]string, n), make([]string, n), make([]string, n)
	indexes, starts, ends := make([]int32, n), make([]int32, n), make([]int32, n)
	for i, c := range b.Chunks {
		if c.Source < 0 || c.Source >= len(sourceTexts) {
			return nil, fmt.Errorf("ingest: chunk %d names source %d of %d", i, c.Source, len(sourceTexts))
		}
		sources[i], texts[i], sums[i] = sourceTexts[c.Source], c.Text, c.Digest
		indexes[i], starts[i], ends[i] = int32(c.Index), int32(c.Span.Start), int32(c.Span.End)
	}
	return query.Args{
		"source_text_sha256s": sources, "indexes": indexes, "texts": texts,
		"span_starts": starts, "span_ends": ends, "text_sha256s": sums,
	}, nil
}

func embeddingsArgs(b docinfer.Batch) (query.Args, error) {
	var sums []string
	var vectors, errs []*string
	seen := map[string]int{}
	for _, c := range b.Chunks {
		var vector, failure *string
		switch {
		case c.Vector != "":
			v, err := docinfer.DecodeVector(c.Vector)
			if err != nil {
				return nil, fmt.Errorf("ingest: chunk %s's vector: %w", c.Digest, err)
			}
			vector = new(vectorText(v))
		case c.Error != "":
			failure = new(c.Error)
		default:
			continue
		}
		if i, ok := seen[c.Digest]; ok {
			if vectors[i] == nil && vector != nil {
				vectors[i], errs[i] = vector, nil
			}
			continue
		}
		seen[c.Digest] = len(sums)
		sums, vectors, errs = append(sums, c.Digest), append(vectors, vector), append(errs, failure)
	}
	return query.Args{"text_sha256s": sums, "vectors": vectors, "errors": errs}, nil
}

func vectorText(v []float32) string {
	var b strings.Builder
	b.WriteByte('[')
	for i, f := range v {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteString(strconv.FormatFloat(float64(f), 'g', -1, 32))
	}
	b.WriteByte(']')
	return b.String()
}

func nullable(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
