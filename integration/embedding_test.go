//go:build integration

package integration_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"testing"
	"time"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/format/completions"
	"github.com/standards-lab/go-web-sdk/webtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

func TestEmbedding_LiveEndpointServesTheActiveSpace(t *testing.T) {
	baseURL := os.Getenv(integration.EmbeddingEnv)
	if baseURL == "" {
		t.Skipf("%s is not set; set it to a live embedding endpoint's base URL to run this test", integration.EmbeddingEnv)
	}
	f := newSearchFixture(t, nil)
	shelf := f.context(t, "shelf")
	model := os.Getenv("MIKOSHI_EMBEDDING_MODEL")
	if model == "" {
		model = "embedding"
	}
	var (
		served, prefix string
		dimensions     int
	)
	if err := f.db.Pool.QueryRowContext(t.Context(), "SELECT served_model, dimensions, query_prefix FROM embedding_space WHERE active").Scan(&served, &dimensions, &prefix); err != nil {
		t.Fatalf("read the active space: %v", err)
	}
	if dimensions != 1024 {
		t.Fatalf("active space dimensions = %d, want 1024", dimensions)
	}
	token := os.Getenv("MIKOSHI_EMBEDDING_TOKEN")
	var opts ai.Options
	if token != "" {
		opts.Token = func(context.Context) (string, error) { return token, nil }
	}
	client, err := ai.New(baseURL, &http.Client{Timeout: 30 * time.Second}, completions.New(completions.Options{}), opts)
	if err != nil {
		t.Fatal(err)
	}
	models, err := client.Models(t.Context())
	if err != nil {
		t.Fatalf("list the endpoint's models: %v", err)
	}
	listed := make(map[string]string, len(models))
	for _, m := range models {
		var native struct {
			Root string `json:"root"`
		}
		if err := json.Unmarshal(m.Native, &native); err != nil {
			t.Fatalf("decode the endpoint's entry for %s: %v", m.ID, err)
		}
		listed[m.ID] = native.Root
	}
	if root, ok := listed[model]; !ok {
		t.Errorf("models = %v, want %s listed", listed, model)
	} else if root != served {
		t.Errorf("model %s serves root %q, want the active space's %s", model, root, served)
	}
	reply, err := client.Embed(t.Context(), &ai.EmbeddingRequest{Model: model, Input: []string{prefix + "harbor"}, InputType: ai.InputNone})
	if err != nil {
		t.Fatalf("embed the query: %v", err)
	}
	if got := len(reply.Vectors[0]); got != dimensions {
		t.Errorf("vector dimensions = %d, want the active space's %d", got, dimensions)
	}

	s := integration.Start(t, integration.Options{Database: f.db, Env: []string{
		"MIKOSHI_EMBEDDING_BASE_URL=" + baseURL,
		"MIKOSHI_EMBEDDING_MODEL=" + model,
		"MIKOSHI_EMBEDDING_TOKEN=" + token,
	}})

	r := webtest.Decode[search.Response](t, s.Client().Get(t, searchPath(shelf, url.Values{"q": {"harbor"}})), http.StatusOK)
	if !r.Semantic.Ran {
		t.Errorf("semantic = %+v, want the query embedded in the active space by %s as %s:\n%s", r.Semantic, served, model, s.Output())
	}
}
