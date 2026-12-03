package integration

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"
	"uuid"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/docinfer"
	"github.com/standards-lab/docproc/dispatch"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/nats"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/upload"
)

// BunreiProfile is the one processing profile a [Bunrei] serves, the
// ingest block's default.
const BunreiProfile = "standard@v1"

const (
	// JobStream is the JetStream stream a [Bunrei] owns and appends its
	// jobs' events to, the bunrei block's default.
	JobStream = "BUNREI_JOBS"
	// JobPrefix is the namespace of a job's subject, bunrei.job.<job>,
	// the bunrei block's default.
	JobPrefix = "bunrei.job"
)

// BunreiEnv names the environment variable that holds the base URL of a
// running Bunrei's API, such as http://127.0.0.1:8082/api; the live ingest
// test runs a service process that submits its content there, follows
// the jobs on the NATS server [BunreiNATSEnv] names, and embeds its
// queries at the endpoint [EmbeddingEnv] names, with
// MIKOSHI_EMBEDDING_TOKEN as its bearer token, and skips when it is
// unset. The integration task leaves it unset.
const BunreiEnv = "MIKOSHI_INTEGRATION_BUNREI"

// BunreiNATSEnv names the environment variable that holds the URL of the
// NATS server a running Bunrei appends its jobs' events to, such as the
// development stack's nats://127.0.0.1:4228; the live ingest test requires
// it when [BunreiEnv] is set.
const BunreiNATSEnv = "MIKOSHI_INTEGRATION_BUNREI_NATS"

// LoadEnv names the environment variable that holds a directory, such as
// one of the demo dataset's files under their names; the live ingest test
// loads each file in it as an item and waits for every ingest to end
// before it records its measurements, and loads nothing when it is unset.
const LoadEnv = "MIKOSHI_INTEGRATION_LOAD"

const (
	bunreiChunk    = 4 << 20
	bunreiRate     = 1 << 20
	bunreiGrace    = 30 * time.Second
	bunreiLifetime = time.Hour
)

// Submission is one request that would queue a job on a [Bunrei]: Via is
// "submit" for a Submit, carrying its idempotency ID, or "upload" for a
// CompleteUpload, carrying the upload it completes, its ID empty. The
// profile, name, media
// type, size, and SHA-256 are the submitted content's; Extract reports
// whether the request asked any extraction; Job is the job it returned,
// empty for a request the fake refused.
type Submission struct {
	Via       string
	ID        string
	Upload    string
	Profile   string
	Name      string
	MediaType string
	Size      int64
	SHA256    string
	Extract   bool
	Job       string
}

type uploaded struct {
	name, mediaType, sha256 string
	size                    int64
}

// Bunrei is a fake of Bunrei's API, served over HTTP by an httptest
// server, for a service process to submit its content to through
// MIKOSHI_BUNREI_BASE_URL: Submit, POST /api/jobs; the resumable upload,
// POST /api/uploads and its appends, served by go-web-sdk's upload
// handler over a memory store; CompleteUpload, POST
// /api/uploads/{upload}/complete; GetJob, GET /api/jobs/{job}, the job
// as the events [Bunrei.Append] appended to it leave it, queued until its
// first; CancelJob, POST /api/jobs/{job}/cancel; and GetOutput, GET
// /api/outputs/{sha256}, of
// the outputs [Bunrei.Output] stored, or 500 for each once
// [Bunrei.FailOutputs] is called. It records every request that would
// queue a job, returns the first job for a Submit repeating an ID, refuses a
// profile other than [BunreiProfile] as Bunrei does, 422 unknown-profile,
// refuses every request while [Bunrei.Refuse] holds, 400 invalid-request,
// and records every cancellation. It owns [JobStream] on the NATS server
// [NATSEnv] names, where [Bunrei.Append] appends a job's events as Bunrei
// does, each job on its own subject.
type Bunrei struct {
	server  *httptest.Server
	journal *nats.Broker

	mu          sync.Mutex
	submissions []Submission
	jobs        map[string]string
	uploads     map[string]uploaded
	completed   []string
	cancelled   []string
	sequences   map[string]int
	last        map[string]uint64
	outputs     map[string][]byte
	failOutputs bool
	states      map[string]client.Job
	refusing    bool
}

// FakeBunrei starts a [Bunrei] and its job stream, both closed when the
// test ends.
func FakeBunrei(t testing.TB) *Bunrei {
	t.Helper()
	b := &Bunrei{
		jobs: map[string]string{}, uploads: map[string]uploaded{},
		sequences: map[string]int{}, last: map[string]uint64{}, outputs: map[string][]byte{},
		states:  map[string]client.Job{},
		journal: jobStream(t),
	}
	logger := slog.New(slog.DiscardHandler)
	api := web.NewGroup("/api")
	api.SetErrorWriter(web.NewErrorWriter(logger))
	api.HandleErr(http.MethodPost, "/jobs", b.submit)
	api.HandleErr(http.MethodGet, "/jobs/{job}", b.job)
	api.HandleErr(http.MethodPost, "/jobs/{job}/cancel", b.cancel)
	api.HandleErr(http.MethodGet, "/outputs/{sha256}", b.output)
	api.HandleErr(http.MethodPost, "/uploads/{upload}/complete", b.complete)
	api.Mount(upload.Handler{
		Store:    upload.NewMemoryStore(),
		Transfer: web.NewTransfer(bunreiChunk, bunreiRate, bunreiGrace),
		Lifetime: bunreiLifetime,
		Complete: b.uploaded,
		Logger:   logger,
	}.Routes("/uploads"))
	router := web.NewRouter()
	router.Mount(web.NewModule(api))
	b.server = httptest.NewServer(router)
	t.Cleanup(b.server.Close)
	return b
}

// URL is the base URL the fake's API routes hang from, the value of
// MIKOSHI_BUNREI_BASE_URL.
func (b *Bunrei) URL() string { return b.server.URL + "/api" }

// Env is the override that points a service process at the fake, which
// turns its ingest on.
func (b *Bunrei) Env() string { return "MIKOSHI_BUNREI_BASE_URL=" + b.URL() }

// CancelRequests is the jobs CancelJob was sent for so far, in their
// order.
func (b *Bunrei) CancelRequests() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return slices.Clone(b.cancelled)
}

func (b *Bunrei) cancel(w http.ResponseWriter, r *http.Request) error {
	b.mu.Lock()
	b.cancelled = append(b.cancelled, r.PathValue("job"))
	b.mu.Unlock()
	w.WriteHeader(http.StatusAccepted)
	return nil
}

func jobStream(t testing.TB) *nats.Broker {
	t.Helper()
	owner := true
	cfg := nats.Config{URL: natsURL(t), Name: "integration-bunrei", Stream: JobStream, Prefix: JobPrefix, Owner: &owner}
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("job stream config: %v", err)
	}
	j, err := nats.New(cfg)
	if err != nil {
		t.Fatalf("job stream: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
	defer cancel()
	if err := j.Start(ctx); err != nil {
		t.Fatalf("start the fake's job stream on %s: %v", cfg.URL, err)
	}
	t.Cleanup(func() {
		sctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
		defer cancel()
		_ = j.Shutdown(sctx)
	})
	return j
}

// Append appends an event of type typ, carrying data as its JSON, to job's
// subject on [JobStream], as Bunrei appends a job's events: a fresh id,
// the source bunrei, the job as its subject and its correlationid, the
// next jobsequence on the job, and the extensions ext adds. It returns the
// event with its stream sequence.
func (b *Bunrei) Append(t testing.TB, job, typ string, data any, ext map[string]string) messaging.Entry {
	t.Helper()
	return b.AppendAt(t, job, typ, time.Now().UTC(), data, ext)
}

// AppendAt appends an event as [Bunrei.Append] does, with when as its
// time, so a test can give a job's event the time of another event.
func (b *Bunrei) AppendAt(t testing.TB, job, typ string, when time.Time, data any, ext map[string]string) messaging.Entry {
	t.Helper()
	body, err := json.Marshal(data)
	if err != nil {
		t.Fatalf("marshal %s's data: %v", typ, err)
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.sequences[job]++
	b.fold(job, typ, body)
	e := event.Event{
		ID: uuid.NewV7().String(), Source: client.Source, Type: typ, Subject: job,
		Time: when, DataContentType: "application/json", Data: body,
		Extensions: map[string]string{client.ExtCorrelation: job, client.ExtSequence: strconv.Itoa(b.sequences[job])},
	}
	maps.Copy(e.Extensions, ext)
	ctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
	defer cancel()
	seq, err := b.journal.Append(ctx, JobPrefix+"."+job, b.last[job], e)
	if err != nil {
		t.Fatalf("append %s to job %s: %v", typ, job, err)
	}
	b.last[job] = seq
	return messaging.Entry{Event: e, Sequence: seq}
}

func (b *Bunrei) fold(job, typ string, body []byte) {
	j := b.states[job]
	j.ID, j.Sequence = job, uint64(b.sequences[job])
	switch typ {
	case client.TypeStarted:
		j.State = client.StateRunning
	case client.TypeCompleted:
		j.State, j.Manifest = client.StateCompleted, new(client.Manifest)
		_ = json.Unmarshal(body, j.Manifest)
	case client.TypeFailed:
		j.State = client.StateFailed
	case client.TypeCancelled:
		j.State = client.StateCancelled
	}
	b.states[job] = j
}

func (b *Bunrei) job(w http.ResponseWriter, r *http.Request) error {
	b.mu.Lock()
	j, ok := b.states[r.PathValue("job")]
	b.mu.Unlock()
	if !ok {
		return problem(w, client.ErrJobNotFound, "no job "+r.PathValue("job"))
	}
	if j.State == "" {
		j.State = client.StateQueued
	}
	return web.WriteJSON(w, http.StatusOK, j)
}

// Refuse makes every later request that would queue a job refused as
// invalid, 400 invalid-request, while on holds.
func (b *Bunrei) Refuse(on bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.refusing = on
}

// Started appends job's bunrei.job.started for attempt, under profile.
func (b *Bunrei) Started(t testing.TB, job string, attempt int, profile docinfer.Profile) messaging.Entry {
	t.Helper()
	return b.Append(t, job, client.TypeStarted, client.Started{Attempt: attempt, Replica: "integration", Profile: profile}, nil)
}

// Batch appends job's bunrei.job.batch carrying batch, with its
// batchdigest and batchchunks.
func (b *Bunrei) Batch(t testing.TB, job string, batch docinfer.Batch) messaging.Entry {
	t.Helper()
	return b.Append(t, job, client.TypeBatch, batch, map[string]string{
		client.ExtBatchDigest: batch.Digest(),
		client.ExtBatchChunks: strconv.Itoa(len(batch.Chunks)),
	})
}

// Output stores content as an output of job and appends the job's
// bunrei.job.output for it: a record output of mediaType on the part
// whose ID is part, carrying the content's SHA-256, which GetOutput
// serves.
func (b *Bunrei) Output(t testing.TB, job, part, mediaType string, content []byte) messaging.Entry {
	t.Helper()
	sum := sha256.Sum256(content)
	digest := hex.EncodeToString(sum[:])
	b.mu.Lock()
	b.outputs[digest] = content
	b.mu.Unlock()
	return b.Append(t, job, client.TypeOutput, dispatch.Event{
		Part:   dispatch.Part{ID: part},
		Output: &dispatch.Output{Kind: dispatch.RecordOutput, Name: "metadata", MediaType: mediaType, SHA256: digest},
	}, nil)
}

// FailOutputs makes every later GetOutput fail with 500.
func (b *Bunrei) FailOutputs() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.failOutputs = true
}

func (b *Bunrei) output(w http.ResponseWriter, r *http.Request) error {
	b.mu.Lock()
	content, ok := b.outputs[r.PathValue("sha256")]
	failing := b.failOutputs
	b.mu.Unlock()
	switch {
	case failing:
		return problem(w, &client.Problem{Status: http.StatusInternalServerError}, "the content store is unavailable")
	case !ok:
		return problem(w, client.ErrOutputNotFound, "no output "+r.PathValue("sha256"))
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	_, err := w.Write(content)
	return err
}

// Completed appends job's bunrei.job.completed carrying manifest.
func (b *Bunrei) Completed(t testing.TB, job string, manifest client.Manifest) messaging.Entry {
	t.Helper()
	return b.Append(t, job, client.TypeCompleted, manifest, nil)
}

// Failed appends job's bunrei.job.failed, on attempt, with message as its
// error.
func (b *Bunrei) Failed(t testing.TB, job string, attempt int, message string) messaging.Entry {
	t.Helper()
	return b.Append(t, job, client.TypeFailed, client.Failed{Attempt: attempt, Error: message}, nil)
}

// Cancelled appends job's bunrei.job.cancelled.
func (b *Bunrei) Cancelled(t testing.TB, job string) messaging.Entry {
	t.Helper()
	return b.Append(t, job, client.TypeCancelled, nil, nil)
}

// ManifestOf is the manifest of a job whose batch events are batches, in
// sequence order, every attempt's: Bunrei's client.Tally of each one's
// batchdigest and batchchunks.
func ManifestOf(t testing.TB, batches ...messaging.Entry) client.Manifest {
	t.Helper()
	var tally client.Tally
	for _, e := range batches {
		chunks, err := strconv.Atoi(e.Event.Extensions[client.ExtBatchChunks])
		if err != nil {
			t.Fatalf("batch %s's %s: %v", e.Event.ID, client.ExtBatchChunks, err)
		}
		tally.Add(e.Event.Extensions[client.ExtBatchDigest], chunks)
	}
	return tally.Manifest()
}

// Redeliver appends e to job's subject a second time, unchanged, under a
// fresh Nats-Msg-Id, so the stream keeps it and a follow reads the event
// again, as a redelivery hands it, and returns its stream sequence.
func (b *Bunrei) Redeliver(t testing.TB, job string, e event.Event) uint64 {
	t.Helper()
	b.mu.Lock()
	defer b.mu.Unlock()
	seq := republish(t, JobPrefix+"."+job, e)
	b.last[job] = seq
	return seq
}

// StandardProfile is the docinfer Profile standard@v1 resolves to as its
// embedding space and chunker go: set A's space, Mikoshi's space 1, and a
// chunker over the same model.
func StandardProfile() docinfer.Profile {
	return docinfer.Profile{
		Embeddings: docinfer.Identity{
			Capability: docinfer.CapabilityEmbeddings,
			Model:      "intfloat/multilingual-e5-large",
			Settings:   `{"request":"1","input_type":"document","prefix":"passage: "}`,
		},
		Dimensions: 1024,
		Chunker:    `{"version":"2","bound":510,"runes":2000,"model":"intfloat/multilingual-e5-large"}`,
	}
}

// EncodeVector is docinfer's wire form of a vector, which
// docinfer.DecodeVector reads: standard base64 of each float32's bits,
// little-endian, in order.
func EncodeVector(v []float32) string {
	b := make([]byte, 4*len(v))
	for i, f := range v {
		binary.LittleEndian.PutUint32(b[4*i:], math.Float32bits(f))
	}
	return base64.StdEncoding.EncodeToString(b)
}

// Submissions is the requests that would queue a job so far, in their
// order, a refused one included.
func (b *Bunrei) Submissions() []Submission {
	b.mu.Lock()
	defer b.mu.Unlock()
	return slices.Clone(b.submissions)
}

func (b *Bunrei) submit(w http.ResponseWriter, r *http.Request) error {
	var cmd client.Submit
	if err := json.NewDecoder(r.Body).Decode(&cmd); err != nil {
		return problem(w, client.ErrInvalidRequest, err.Error())
	}
	sum := sha256.Sum256(cmd.Content)
	s := Submission{
		Via: "submit", ID: cmd.ID, Profile: cmd.Profile, Name: cmd.Name, MediaType: cmd.MediaType,
		Size: int64(len(cmd.Content)), SHA256: hex.EncodeToString(sum[:]),
		Extract: cmd.Extract != nil || cmd.Document != nil || cmd.Timeline != nil,
	}
	return b.queue(w, s, cmd.ID)
}

// Uploads is the IDs of the resumable uploads completed so far, in their
// order.
func (b *Bunrei) Uploads() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return slices.Clone(b.completed)
}

func (b *Bunrei) uploaded(w http.ResponseWriter, _ *http.Request, f upload.File, content io.Reader) error {
	h := sha256.New()
	n, err := io.Copy(h, content)
	if err != nil {
		return err
	}
	b.mu.Lock()
	b.uploads[f.ID] = uploaded{name: f.Name, mediaType: f.MediaType, sha256: hex.EncodeToString(h.Sum(nil)), size: n}
	b.completed = append(b.completed, f.ID)
	b.mu.Unlock()
	return web.WriteJSON(w, http.StatusOK, client.Upload{ID: f.ID})
}

func (b *Bunrei) complete(w http.ResponseWriter, r *http.Request) error {
	var cmd client.CompleteUpload
	if err := json.NewDecoder(r.Body).Decode(&cmd); err != nil {
		return problem(w, client.ErrInvalidRequest, err.Error())
	}
	b.mu.Lock()
	u, ok := b.uploads[r.PathValue("upload")]
	b.mu.Unlock()
	if !ok {
		return problem(w, client.ErrUploadNotFound, "no completed upload "+r.PathValue("upload"))
	}
	s := Submission{
		Via: "upload", Upload: r.PathValue("upload"), Profile: cmd.Profile, Name: u.name, MediaType: u.mediaType, Size: u.size, SHA256: u.sha256,
		Extract: cmd.Extract != nil || cmd.Document != nil || cmd.Timeline != nil,
	}
	return b.queue(w, s, "upload/"+r.PathValue("upload"))
}

func (b *Bunrei) queue(w http.ResponseWriter, s Submission, key string) error {
	b.mu.Lock()
	if b.refusing {
		b.submissions = append(b.submissions, s)
		b.mu.Unlock()
		return problem(w, client.ErrInvalidRequest, "the fake refuses every request")
	}
	if s.Profile != BunreiProfile {
		b.submissions = append(b.submissions, s)
		b.mu.Unlock()
		return problem(w, client.ErrUnknownProfile, "no profile "+s.Profile)
	}
	job, ok := b.jobs[key]
	if !ok {
		job = uuid.NewV7().String()
		b.jobs[key] = job
		b.states[job] = client.Job{ID: job, Profile: s.Profile, Name: s.Name, Size: s.Size, SHA256: s.SHA256}
	}
	s.Job = job
	b.submissions = append(b.submissions, s)
	b.mu.Unlock()
	return web.WriteJSON(w, http.StatusAccepted, client.Job{
		ID: job, Profile: s.Profile, Name: s.Name, Size: s.Size, SHA256: s.SHA256, State: client.StateQueued,
	})
}

func problem(w http.ResponseWriter, p *client.Problem, detail string) error {
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(p.Status)
	return json.NewEncoder(w).Encode(client.Problem{Type: p.Type, Title: http.StatusText(p.Status), Status: p.Status, Detail: detail})
}
