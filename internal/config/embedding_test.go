package config_test

import (
	"strings"
	"testing"
	"time"

	libconfig "github.com/standards-lab/go-core/config"

	"github.com/JaimeStill/capstone-mikoshi/internal/config"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func TestEmbedding_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	e := cfg.Embedding
	if e.BaseURL != "" || e.Model != "" || e.Token != "" {
		t.Errorf("base_url, model, token = %q, %q, %q, want all empty", e.BaseURL, e.Model, e.Token)
	}
	if got := e.Timeout.Duration(); got != 30*time.Second {
		t.Errorf("Embedding.Timeout = %s, want 30s", got)
	}
	if e.Env != (config.EmbeddingEnv{}) {
		t.Errorf("Embedding.Env = %+v, want empty under the empty prefix", e.Env)
	}
}

func TestEmbedding_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{}
	base.Embedding.BaseURL = "http://a/v1"
	base.Embedding.Model = "m"
	base.Embedding.Timeout = new(libconfig.Duration(time.Second))

	overlay := &config.Config{}
	overlay.Embedding.BaseURL = "http://b/v1"
	overlay.Embedding.Token = "t"

	base.Merge(overlay)

	e := base.Embedding
	if e.BaseURL != "http://b/v1" || e.Model != "m" || e.Token != "t" {
		t.Errorf("base_url, model, token = %q, %q, %q, want http://b/v1, m, t", e.BaseURL, e.Model, e.Token)
	}
	if got := e.Timeout.Duration(); got != time.Second {
		t.Errorf("Embedding.Timeout = %s, want 1s", got)
	}
}

func TestEmbedding_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_EMBEDDING_BASE_URL", "https://embed.example/v1")
	t.Setenv("MIKOSHI_EMBEDDING_MODEL", "some/model")
	t.Setenv("MIKOSHI_EMBEDDING_TOKEN", "from-env")
	t.Setenv("MIKOSHI_EMBEDDING_TIMEOUT", "5s")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	e := cfg.Embedding
	if e.BaseURL != "https://embed.example/v1" || e.Model != "some/model" || e.Token != "from-env" {
		t.Errorf("base_url, model, token = %q, %q, %q, want the environment's", e.BaseURL, e.Model, e.Token)
	}
	if got := e.Timeout.Duration(); got != 5*time.Second {
		t.Errorf("Embedding.Timeout = %s, want 5s", got)
	}
	want := config.EmbeddingEnv{
		BaseURL: "MIKOSHI_EMBEDDING_BASE_URL",
		Model:   "MIKOSHI_EMBEDDING_MODEL",
		Token:   "MIKOSHI_EMBEDDING_TOKEN",
		Timeout: "MIKOSHI_EMBEDDING_TIMEOUT",
	}
	if e.Env != want {
		t.Errorf("Embedding.Env = %+v, want %+v", e.Env, want)
	}
}

func TestEmbedding_FinalizeRejectsInvalidEndpoint(t *testing.T) {
	const token = "s3cret-token"
	cases := map[string]struct {
		env  map[string]string
		want string
	}{
		"timeout zero":            {map[string]string{"TIMEOUT": "0s"}, "timeout must be positive"},
		"timeout negative":        {map[string]string{"TIMEOUT": "-1s"}, "timeout must be positive"},
		"timeout not a duration":  {map[string]string{"TIMEOUT": "soon"}, "MIKOSHI_EMBEDDING_TIMEOUT"},
		"base_url unparsable":     {map[string]string{"BASE_URL": "http://[::1"}, "base_url must be an absolute"},
		"base_url relative":       {map[string]string{"BASE_URL": "embedding/v1"}, "base_url must be an absolute"},
		"base_url without host":   {map[string]string{"BASE_URL": "http:///v1"}, "base_url must be an absolute"},
		"base_url another scheme": {map[string]string{"BASE_URL": "ftp://host/v1"}, "base_url must be an absolute"},
		"model missing":           {map[string]string{"BASE_URL": "http://host/v1"}, "model required"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Setenv("MIKOSHI_EMBEDDING_TOKEN", token)
			for k, v := range tc.env {
				t.Setenv("MIKOSHI_EMBEDDING_"+k, v)
			}

			cfg := configtest.Minimal()
			err := cfg.Finalize("mikoshi")
			if err == nil {
				t.Fatal("Finalize accepted an invalid embedding endpoint")
			}
			if !strings.Contains(err.Error(), "embedding:") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want the embedding block wrap naming %s", err, tc.want)
			}
			if strings.Contains(err.Error(), token) {
				t.Errorf("error = %v, carries the token", err)
			}
		})
	}
}
