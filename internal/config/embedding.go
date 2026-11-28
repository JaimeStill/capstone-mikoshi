package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"time"

	libconfig "github.com/standards-lab/go-core/config"
)

const defaultEmbeddingTimeout = 30 * time.Second

// EmbeddingConfig is the embedding endpoint search embeds a query through:
// its OpenAI-compatible base URL, the served model, the bearer token, and
// the timeout of one request. An empty BaseURL configures no endpoint, and
// search runs lexical-only. Token comes from the secrets layer or the
// environment, never a committed file, and Finalize's errors never carry
// it.
type EmbeddingConfig struct {
	BaseURL string              `json:"base_url"`
	Model   string              `json:"model"`
	Token   string              `json:"token"`
	Timeout *libconfig.Duration `json:"timeout"`
	// Env records the environment-variable names Finalize composed and read.
	Env EmbeddingEnv `json:"-"`
}

// EmbeddingEnv holds the environment-variable names of the embedding block.
type EmbeddingEnv struct {
	BaseURL string
	Model   string
	Token   string
	Timeout string
}

// Merge overlays src's set fields onto the receiver.
func (c *EmbeddingConfig) Merge(src *EmbeddingConfig) {
	if src == nil {
		return
	}
	if src.BaseURL != "" {
		c.BaseURL = src.BaseURL
	}
	if src.Model != "" {
		c.Model = src.Model
	}
	if src.Token != "" {
		c.Token = src.Token
	}
	if src.Timeout != nil {
		v := *src.Timeout
		c.Timeout = &v
	}
}

// Finalize applies the default 30s timeout, reads the block's environment
// overrides, and validates: a positive timeout, and, when BaseURL is set,
// an absolute http or https URL and a model. An empty prefix composes
// empty names, which disable the overrides.
func (c *EmbeddingConfig) Finalize(envPrefix string) error {
	if c.Timeout == nil {
		c.Timeout = new(libconfig.Duration(defaultEmbeddingTimeout))
	}
	c.Env = EmbeddingEnv{
		BaseURL: libconfig.EnvName(envPrefix, "embedding_base_url"),
		Model:   libconfig.EnvName(envPrefix, "embedding_model"),
		Token:   libconfig.EnvName(envPrefix, "embedding_token"),
		Timeout: libconfig.EnvName(envPrefix, "embedding_timeout"),
	}
	for _, f := range []struct {
		dest *string
		name string
	}{
		{&c.BaseURL, c.Env.BaseURL},
		{&c.Model, c.Env.Model},
		{&c.Token, c.Env.Token},
	} {
		if v := os.Getenv(f.name); v != "" {
			*f.dest = v
		}
	}
	if err := libconfig.SetDurationFromEnv(&c.Timeout, c.Env.Timeout); err != nil {
		return err
	}
	if *c.Timeout <= 0 {
		return fmt.Errorf("timeout must be positive, got %s", *c.Timeout)
	}
	if c.BaseURL == "" {
		return nil
	}
	u, err := url.Parse(c.BaseURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return errors.New("base_url must be an absolute http or https URL")
	}
	if c.Model == "" {
		return errors.New("model required when base_url is set")
	}
	return nil
}
