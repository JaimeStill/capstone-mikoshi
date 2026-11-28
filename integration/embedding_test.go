//go:build integration

package integration_test

import (
	"io"
	"os"
	"slices"
	"testing"

	"github.com/JaimeStill/capstone-mikoshi/integration"
	"github.com/JaimeStill/capstone-mikoshi/internal/app"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func TestEmbedding_LiveEndpointServesTheActiveSpace(t *testing.T) {
	baseURL := os.Getenv(integration.EmbeddingEnv)
	if baseURL == "" {
		t.Skipf("%s is not set; set it to a live embedding endpoint's base URL to run this test", integration.EmbeddingEnv)
	}
	db := integration.Migrated(t)
	var model, prefix string
	var dimensions int
	if err := db.Pool.QueryRowContext(t.Context(),
		"SELECT served_model, dimensions, query_prefix FROM embedding_space WHERE active").Scan(&model, &dimensions, &prefix); err != nil {
		t.Fatalf("read the active space: %v", err)
	}
	if dimensions != 1024 {
		t.Fatalf("active space dimensions = %d, want 1024", dimensions)
	}

	cfg := configtest.Config(t)
	cfg.Embedding.BaseURL = baseURL
	cfg.Embedding.Model = model
	cfg.Embedding.Token = os.Getenv("MIKOSHI_EMBEDDING_TOKEN")
	a := app.New(cfg, io.Discard)
	sys, err := a.Graph().Build(a.Nodes().Embedding, a.Nodes().Embedder)
	if err != nil {
		t.Fatalf("build the embedding client: %v", err)
	}

	models, err := sys.Get(a.Nodes().Embedding).Models(t.Context())
	if err != nil {
		t.Fatalf("Models: %v", err)
	}
	ids := make([]string, len(models))
	for i, m := range models {
		ids[i] = m.ID
	}
	if !slices.Contains(ids, model) {
		t.Errorf("Models = %v, want the active space's %s among them", ids, model)
	}

	vector, err := sys.Get(a.Nodes().Embedder).Embed(t.Context(), prefix+"harbor")
	if err != nil {
		t.Fatalf("Embed: %v", err)
	}
	if len(vector) != dimensions {
		t.Errorf("Embed = %d dimensions, want the active space's %d", len(vector), dimensions)
	}
}
