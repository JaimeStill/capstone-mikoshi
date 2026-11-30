package app_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"slices"
	"testing"
	"time"

	"github.com/standards-lab/go-ai/aitest"
	libconfig "github.com/standards-lab/go-core/config"
	"github.com/standards-lab/go-core/lifecycle"

	"github.com/JaimeStill/capstone-mikoshi/internal/app"
	"github.com/JaimeStill/capstone-mikoshi/internal/app/apptest"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func TestGraph_NoEmbedderWithoutABaseURL(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	sys, err := a.Graph().Build(a.Nodes().Embedder)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if c := sys.Get(a.Nodes().Embedding); c != nil {
		t.Errorf("embedding = %v, want no client", c)
	}
	if e := sys.Get(a.Nodes().Embedder); e != nil {
		t.Errorf("embedder = %v, want none", e)
	}
}

func TestGraph_EmbedderSendsTheQueryAsGivenWithTheModelAndToken(t *testing.T) {
	e := aitest.Serve(t, aitest.Routes{
		Embeddings: func(context.Context, aitest.EmbeddingRequest) aitest.Reply {
			return aitest.EmbeddingsReply{Vectors: [][]float32{{0.5, 0.25}}}
		},
	})
	cfg := configtest.Config(t)
	cfg.Embedding.BaseURL = e.URL()
	cfg.Embedding.Model = "e5"
	cfg.Embedding.Token = "secret-token"
	a := app.New(cfg, io.Discard)
	sys, err := a.Graph().Build(a.Nodes().Embedder)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}

	v, err := sys.Get(a.Nodes().Embedder).Embed(t.Context(), "query: harbor")
	if err != nil || !slices.Equal(v, []float32{0.5, 0.25}) {
		t.Fatalf("Embed = %v, %v, want the endpoint's vector", v, err)
	}
	reqs := e.Requests()
	if len(reqs) != 1 || reqs[0].Header.Get("Authorization") != "Bearer secret-token" {
		t.Fatalf("requests = %+v, want one bearing the token", reqs)
	}
	var sent struct {
		Model string   `json:"model"`
		Input []string `json:"input"`
	}
	if err := json.Unmarshal(reqs[0].Body, &sent); err != nil || sent.Model != "e5" || !slices.Equal(sent.Input, []string{"query: harbor"}) {
		t.Errorf("request = %+v, %v, want model e5 and the text as given", sent, err)
	}
}

func TestGraph_EmbedderTimeoutBoundsEachCall(t *testing.T) {
	e := aitest.Serve(t, aitest.Routes{
		Embeddings: func(ctx context.Context, _ aitest.EmbeddingRequest) aitest.Reply {
			<-ctx.Done()
			return aitest.ErrorReply{}
		},
	})
	cfg := configtest.Config(t)
	cfg.Embedding.BaseURL = e.URL()
	cfg.Embedding.Model = "e5"
	cfg.Embedding.Timeout = new(libconfig.Duration(100 * time.Millisecond))
	a := app.New(cfg, io.Discard)
	sys, err := a.Graph().Build(a.Nodes().Embedder)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}

	_, err = sys.Get(a.Nodes().Embedder).Embed(t.Context(), "q")
	var netErr net.Error
	if !errors.As(err, &netErr) || !netErr.Timeout() {
		t.Errorf("Embed of a stalled endpoint = %v, want a timeout", err)
	}
}

func TestGraph_EmbeddingJoinsNoReadinessCheck(t *testing.T) {
	cfg := configtest.Config(t)
	cfg.Embedding.BaseURL = "http://" + net.JoinHostPort("127.0.0.1", "1") + "/v1"
	cfg.Embedding.Model = "e5"
	a := app.New(cfg, io.Discard)
	sys := apptest.BuildAsRun(t, a)
	if !sys.Has(a.Nodes().Embedding) {
		t.Fatalf("the run set does not build the embedding client\nlayers:\n%s", sys)
	}

	var got []string
	for _, c := range lifecycle.New(sys, cfg.Config).Checks() {
		got = append(got, c.Name)
	}
	if want := []string{"database", "storage", "broker", "schema", "sweeper", "relay", "ingest submitter", "ingest followers", "ingest exhauster"}; !slices.Equal(got, want) {
		t.Errorf("checks = %v, want %v", got, want)
	}
}
