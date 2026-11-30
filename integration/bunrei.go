package integration

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"
	"time"
	"uuid"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/upload"
)

// BunreiProfile is the one processing profile a [Bunrei] serves, the
// ingest block's default.
const BunreiProfile = "standard@v1"

const (
	bunreiChunk    = 4 << 20
	bunreiRate     = 1 << 20
	bunreiGrace    = 30 * time.Second
	bunreiLifetime = time.Hour
)

// Submission is one request that would queue a job on a [Bunrei]: Via is
// "submit" for a Submit, carrying its idempotency ID, or "upload" for a
// CompleteUpload of an upload, its ID empty. The profile, name, media
// type, size, and SHA-256 are the submitted content's; Extract reports
// whether the request asked any extraction; Job is the job it returned,
// empty for a request the fake refused.
type Submission struct {
	Via       string
	ID        string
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
// handler over a memory store; and CompleteUpload, POST
// /api/uploads/{upload}/complete. It records every request that would
// queue a job, returns the first job for a Submit repeating an ID, and
// refuses a profile other than [BunreiProfile] as Bunrei does, 422
// unknown-profile.
type Bunrei struct {
	server *httptest.Server

	mu          sync.Mutex
	submissions []Submission
	jobs        map[string]string
	uploads     map[string]uploaded
}

// FakeBunrei starts a [Bunrei], closed when the test ends.
func FakeBunrei(t testing.TB) *Bunrei {
	t.Helper()
	b := &Bunrei{jobs: map[string]string{}, uploads: map[string]uploaded{}}
	logger := slog.New(slog.DiscardHandler)
	api := web.NewGroup("/api")
	api.SetErrorWriter(web.NewErrorWriter(logger))
	api.HandleErr(http.MethodPost, "/jobs", b.submit)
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

// Env is the override that points a service process at the fake.
func (b *Bunrei) Env() string { return "MIKOSHI_BUNREI_BASE_URL=" + b.URL() }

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

func (b *Bunrei) uploaded(w http.ResponseWriter, _ *http.Request, f upload.File, content io.Reader) error {
	h := sha256.New()
	n, err := io.Copy(h, content)
	if err != nil {
		return err
	}
	b.mu.Lock()
	b.uploads[f.ID] = uploaded{name: f.Name, mediaType: f.MediaType, sha256: hex.EncodeToString(h.Sum(nil)), size: n}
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
		Via: "upload", Profile: cmd.Profile, Name: u.name, MediaType: u.mediaType, Size: u.size, SHA256: u.sha256,
		Extract: cmd.Extract != nil || cmd.Document != nil || cmd.Timeline != nil,
	}
	return b.queue(w, s, "upload/"+r.PathValue("upload"))
}

func (b *Bunrei) queue(w http.ResponseWriter, s Submission, key string) error {
	b.mu.Lock()
	if s.Profile != BunreiProfile {
		b.submissions = append(b.submissions, s)
		b.mu.Unlock()
		return problem(w, client.ErrUnknownProfile, "no profile "+s.Profile)
	}
	job, ok := b.jobs[key]
	if !ok {
		job = uuid.NewV7().String()
		b.jobs[key] = job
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
