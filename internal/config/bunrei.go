package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"

	libconfig "github.com/standards-lab/go-core/config"
	"github.com/standards-lab/go-messaging/nats"
)

const (
	defaultBunreiStream = "BUNREI_JOBS"
	defaultBunreiPrefix = "bunrei.job"
)

// BunreiConfig is how Mikoshi reaches Bunrei: BaseURL, the absolute http
// or https URL Bunrei's API routes hang from, such as
// http://127.0.0.1:8080/api, and NATS, Bunrei's job stream, which Mikoshi
// binds as a consumer, never its owner. An empty BaseURL turns ingest off:
// nothing is submitted, and every item reads its ingest as pending.
type BunreiConfig struct {
	BaseURL string      `json:"base_url"`
	NATS    nats.Config `json:"nats"`
	// Env records the environment-variable names Finalize composed and read.
	Env BunreiEnv `json:"-"`
}

// BunreiEnv holds the environment-variable names of the bunrei block
// beyond its nats block's, which go-messaging's provider composes under
// <PREFIX>_BUNREI_NATS_.
type BunreiEnv struct {
	BaseURL string
}

// Merge overlays src's set fields onto the receiver, its nats block
// through that block's own Merge.
func (c *BunreiConfig) Merge(src *BunreiConfig) {
	if src == nil {
		return
	}
	if src.BaseURL != "" {
		c.BaseURL = src.BaseURL
	}
	c.NATS.Merge(&src.NATS)
}

// Finalize defaults the job stream to BUNREI_JOBS and its prefix to
// bunrei.job, reads the block's environment overrides, the nats block's
// as <PREFIX>_BUNREI_NATS_URL and the rest go-messaging's provider reads,
// and validates: when BaseURL is set, an absolute http or https URL; a
// nats block go-messaging's provider accepts; and a nats block that does
// not own the stream, since Bunrei owns it. An empty prefix composes empty
// names, which disable the overrides.
func (c *BunreiConfig) Finalize(envPrefix string) error {
	if c.NATS.Stream == "" {
		c.NATS.Stream = defaultBunreiStream
	}
	if c.NATS.Prefix == "" {
		c.NATS.Prefix = defaultBunreiPrefix
	}
	c.Env = BunreiEnv{BaseURL: libconfig.EnvName(envPrefix, "bunrei_base_url")}
	if v := os.Getenv(c.Env.BaseURL); v != "" {
		c.BaseURL = v
	}
	if err := c.NATS.Finalize(libconfig.EnvName(envPrefix, "bunrei")); err != nil {
		return err
	}
	if c.NATS.Owner != nil && *c.NATS.Owner {
		return errors.New("nats: owner must not be set; Bunrei owns its job stream")
	}
	if c.BaseURL == "" {
		return nil
	}
	u, err := url.Parse(c.BaseURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("base_url must be an absolute http or https URL, got %q", c.BaseURL)
	}
	return nil
}
