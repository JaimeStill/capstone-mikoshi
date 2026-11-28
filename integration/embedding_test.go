//go:build integration

package integration_test

import (
	"net/http"
	"net/url"
	"os"
	"testing"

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
	var model string
	if err := f.db.Pool.QueryRowContext(t.Context(), "SELECT served_model FROM embedding_space WHERE active").Scan(&model); err != nil {
		t.Fatalf("read the active space: %v", err)
	}
	s := integration.Start(t, integration.Options{Database: f.db, Env: []string{
		"MIKOSHI_EMBEDDING_BASE_URL=" + baseURL,
		"MIKOSHI_EMBEDDING_MODEL=" + model,
		"MIKOSHI_EMBEDDING_TOKEN=" + os.Getenv("MIKOSHI_EMBEDDING_TOKEN"),
	}})

	r := webtest.Decode[search.Response](t, s.Client().Get(t, searchPath(shelf, url.Values{"q": {"harbor"}})), http.StatusOK)
	if !r.Semantic.Ran {
		t.Errorf("semantic = %+v, want the query embedded in the active space by %s:\n%s", r.Semantic, model, s.Output())
	}
}
