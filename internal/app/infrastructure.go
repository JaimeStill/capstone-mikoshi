package app

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/JaimeStill/capstone-bunrei/client"
	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-ai/format/completions"

	"github.com/standards-lab/go-core/graph"
	"github.com/standards-lab/go-core/lifecycle"
	"github.com/standards-lab/go-core/logging"
	"github.com/standards-lab/go-database"
	"github.com/standards-lab/go-database/postgres"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/inbox"
	"github.com/standards-lab/go-messaging/nats"
	msgpg "github.com/standards-lab/go-messaging/postgres"
	"github.com/standards-lab/go-storage"
	"github.com/standards-lab/go-storage/s3"
	"github.com/standards-lab/sqlate"
	pgdialect "github.com/standards-lab/sqlate/postgres"
	"github.com/standards-lab/sqlate/query"

	"github.com/JaimeStill/capstone-mikoshi/data"
)

func defineInfrastructure(g *graph.Graph, n *Nodes) {
	n.LifecycleConfig = g.Define("lifecycle config", n.newLifecycleConfig)
	n.Logger = g.Define("logger", n.newLogger)
	n.Database = g.Define("database", n.newDatabase)
	n.Storage = g.Define("storage", n.newStorage)
	n.Broker = g.Define("broker", n.newBroker)
	n.SQL = g.Define("sql", n.newSQL)
	n.Embedding = g.Define("embedding", n.newEmbedding)
	n.Agent = g.Define("agent", n.newAgent)
	n.Bunrei = g.Define("bunrei", n.newBunrei)
	n.BunreiJobs = g.Define("bunrei jobs", n.newBunreiJobs)
	n.IngestQueue = g.Define("ingest queue", n.newIngestQueue)
	n.Inbox = g.Define("inbox", n.newInbox)
}

func (n *Nodes) newLifecycleConfig(s *graph.Scope) (lifecycle.Config, error) {
	return s.Use(n.Config).Config, nil
}

func (n *Nodes) newLogger(s *graph.Scope) (*slog.Logger, error) {
	return logging.New(s.Use(n.Writer), s.Use(n.Config).Log), nil
}

func (n *Nodes) newDatabase(s *graph.Scope) (*database.DB, error) {
	return postgres.New(s.Use(n.Config).Database)
}

func (n *Nodes) newStorage(s *graph.Scope) (*storage.Store, error) {
	cfg := s.Use(n.Config).Storage
	client, err := s3.New(cfg)
	if err != nil {
		return nil, err
	}
	return storage.New(client, cfg), nil
}

func (n *Nodes) newBroker(s *graph.Scope) (*nats.Broker, error) {
	return nats.New(s.Use(n.Config).NATS)
}

func (n *Nodes) newSQL(s *graph.Scope) (*data.Database, error) {
	session := sqlate.Wrap(s.Use(n.Database).Conn(), pgdialect.Dialect{})
	return data.New(session, query.MustCatalog(query.Patterns())), nil
}

func (n *Nodes) newEmbedding(s *graph.Scope) (*ai.Client, error) {
	cfg := s.Use(n.Config).Embedding
	return modelClient(cfg.BaseURL, cfg.Token, cfg.Timeout.Duration())
}

func (n *Nodes) newAgent(s *graph.Scope) (*ai.Client, error) {
	cfg := s.Use(n.Config).Agent
	return modelClient(cfg.BaseURL, cfg.Token, cfg.Timeout.Duration())
}

func (n *Nodes) newBunrei(s *graph.Scope) (*client.Client, error) {
	cfg := s.Use(n.Config).Bunrei
	if cfg.BaseURL == "" {
		return nil, nil
	}
	return client.New(cfg.BaseURL, &http.Client{})
}

func (n *Nodes) newBunreiJobs(s *graph.Scope) (messaging.Journal, error) {
	if s.Use(n.Bunrei) == nil {
		return nil, nil
	}
	return nats.New(s.Use(n.Config).Bunrei.NATS)
}

func (n *Nodes) newIngestQueue(s *graph.Scope) (messaging.Queue, error) {
	if s.Use(n.Bunrei) == nil {
		return nil, nil
	}
	return nats.NewQueue(s.Use(n.Config).Ingest.NATSQueue)
}

func (n *Nodes) newInbox(*graph.Scope) (*inbox.Inbox, error) {
	return inbox.New(msgpg.Inbox())
}

func modelClient(baseURL, token string, timeout time.Duration) (*ai.Client, error) {
	if baseURL == "" {
		return nil, nil
	}
	var opts ai.Options
	if token != "" {
		opts.Token = func(context.Context) (string, error) { return token, nil }
	}
	return ai.New(baseURL, &http.Client{Timeout: timeout}, completions.New(completions.Options{}), opts)
}
