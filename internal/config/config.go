package config

import (
	"fmt"

	libconfig "github.com/standards-lab/go-core/config"
	"github.com/standards-lab/go-core/lifecycle"
	"github.com/standards-lab/go-core/logging"
	"github.com/standards-lab/go-database"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/nats"
	"github.com/standards-lab/go-storage"
	"github.com/standards-lab/go-web-sdk"
)

const envPrefix = "mikoshi"

// Config is the service's root configuration: the library capability blocks
// (the database, the object store, the messaging runtime, and its NATS
// broker among them) plus the service-owned read, upload, sweep, search, and
// event relay policies, the embedding endpoint, the agent the chat answers
// through, and the ingest policy with the Bunrei service it submits content
// to. It
// embeds the lifecycle Coordinator's configuration by value and untagged,
// so its shutdown_timeout is a top-level key and ShutdownTimeout a promoted
// field; Config.Config is that lifecycle block, the one the composition
// root hands the Coordinator.
type Config struct {
	lifecycle.Config

	Log       logging.Config   `json:"log"`
	Server    web.Config       `json:"server"`
	Database  database.Config  `json:"database"`
	Storage   storage.Config   `json:"storage"`
	Messaging messaging.Config `json:"messaging"`
	NATS      nats.Config      `json:"nats"`
	Reads     ReadsConfig      `json:"reads"`
	Uploads   UploadsConfig    `json:"uploads"`
	Sweep     SweepConfig      `json:"sweep"`
	Search    SearchConfig     `json:"search"`
	Events    EventsConfig     `json:"events"`
	Embedding EmbeddingConfig  `json:"embedding"`
	Agent     AgentConfig      `json:"agent"`
	Ingest    IngestConfig     `json:"ingest"`
	Bunrei    BunreiConfig     `json:"bunrei"`
}

// Merge overlays src's set fields onto the receiver, delegating each block
// to its own Merge.
func (c *Config) Merge(src *Config) {
	if src == nil {
		return
	}
	c.Config.Merge(&src.Config)
	c.Log.Merge(&src.Log)
	c.Server.Merge(&src.Server)
	c.Database.Merge(&src.Database)
	c.Storage.Merge(&src.Storage)
	c.Messaging.Merge(&src.Messaging)
	c.NATS.Merge(&src.NATS)
	c.Reads.Merge(&src.Reads)
	c.Uploads.Merge(&src.Uploads)
	c.Sweep.Merge(&src.Sweep)
	c.Search.Merge(&src.Search)
	c.Events.Merge(&src.Events)
	c.Embedding.Merge(&src.Embedding)
	c.Agent.Merge(&src.Agent)
	c.Ingest.Merge(&src.Ingest)
	c.Bunrei.Merge(&src.Bunrei)
}

// Finalize finalizes each block under the same prefix, the lifecycle block
// first, and validates. It satisfies the config package's Load contract.
// The lifecycle block's error returns as it is, unlabelled, since it names
// its own key or variable: it applies the 10s default shutdown timeout,
// reads <PREFIX>_SHUTDOWN_TIMEOUT, and rejects a non-positive timeout, on
// which the lifecycle coordinator panics. The nats block's error returns
// unlabelled too, since go-messaging's provider labels its own ("nats:
// config: ..."). An empty prefix composes empty variable names, which read
// as no override, so it disables every environment override; tests use this
// hermetic form.
func (c *Config) Finalize(envPrefix string) error {
	if err := c.Config.Finalize(envPrefix); err != nil {
		return err
	}
	if err := c.Log.Finalize(envPrefix); err != nil {
		return fmt.Errorf("log: %w", err)
	}
	if err := c.Server.Finalize(envPrefix); err != nil {
		return fmt.Errorf("server: %w", err)
	}
	if err := c.Database.Finalize(envPrefix); err != nil {
		return fmt.Errorf("database: %w", err)
	}
	if err := c.Storage.Finalize(envPrefix); err != nil {
		return fmt.Errorf("storage: %w", err)
	}
	if err := c.Messaging.Finalize(envPrefix); err != nil {
		return fmt.Errorf("messaging: %w", err)
	}
	if err := c.NATS.Finalize(envPrefix); err != nil {
		return err
	}
	if err := c.Reads.Finalize(envPrefix); err != nil {
		return fmt.Errorf("reads: %w", err)
	}
	if err := c.Uploads.Finalize(envPrefix); err != nil {
		return fmt.Errorf("uploads: %w", err)
	}
	if err := c.Sweep.Finalize(envPrefix); err != nil {
		return fmt.Errorf("sweep: %w", err)
	}
	if err := c.Search.Finalize(envPrefix); err != nil {
		return fmt.Errorf("search: %w", err)
	}
	if err := c.Events.Finalize(envPrefix); err != nil {
		return fmt.Errorf("events: %w", err)
	}
	if err := c.Embedding.Finalize(envPrefix); err != nil {
		return fmt.Errorf("embedding: %w", err)
	}
	if err := c.Agent.Finalize(envPrefix); err != nil {
		return fmt.Errorf("agent: %w", err)
	}
	if err := c.Ingest.Finalize(envPrefix); err != nil {
		return fmt.Errorf("ingest: %w", err)
	}
	if err := c.Bunrei.Finalize(envPrefix); err != nil {
		return fmt.Errorf("bunrei: %w", err)
	}
	return nil
}

// Load reads the layered configuration files and finalizes the result under
// the service's env prefix.
func Load() (*Config, error) {
	return libconfig.Load[Config](libconfig.Options{
		EnvPrefix: envPrefix,
	})
}
