package app

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"time"

	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-core/graph"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/upload"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/events"
	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/domain/uploads"
)

const (
	apiPrefix     = "/api"
	itemsPath     = apiPrefix + "/items"
	uploadsPrefix = "/uploads"
)

func defineDomain(g *graph.Graph, n *Nodes) {
	n.Contexts = g.Define("contexts", n.newContexts)
	n.Uploads = g.Define("uploads", n.newUploads)
	n.Items = g.Define("items", n.newItems)
	n.Embedder = g.Define("embedder", n.newEmbedder)
	n.Search = g.Define("search", n.newSearch)
	n.Chat = g.Define("chat", n.newChat)
	n.Ingest = g.Define("ingest", n.newIngest)
	n.IngestReader = g.Define("ingest reader", n.newIngestReader)
	n.Events = g.Define("events", n.newEvents)
}

func (n *Nodes) newContexts(s *graph.Scope) (*contexts.Service, error) {
	db := s.Use(n.SQL)
	return contexts.New(db, items.FilterFields(db), s.Use(n.Runtime).Recorder), nil
}

func (n *Nodes) newUploads(s *graph.Scope) (*uploads.Service, error) {
	return uploads.New(s.Use(n.SQL)), nil
}

func (n *Nodes) newItems(s *graph.Scope) (*items.Service, error) {
	var profile string
	if s.Use(n.Bunrei) != nil {
		profile = s.Use(n.Config).Ingest.Profile
	}
	return items.New(s.Use(n.SQL), s.Use(n.Storage), s.Use(n.Contexts), s.Use(n.Runtime).Recorder, profile), nil
}

func (n *Nodes) newIngest(s *graph.Scope) (*ingest.Service, error) {
	bunrei := s.Use(n.Bunrei)
	if bunrei == nil {
		return nil, nil
	}
	cfg := s.Use(n.Config)
	return ingest.New(s.Use(n.SQL), ingest.Dependencies{
		Items:      s.Use(n.Items),
		Bunrei:     bunrei,
		Profile:    cfg.Ingest.Profile,
		Jobs:       s.Use(n.BunreiJobs),
		JobsPrefix: cfg.Bunrei.NATS.Prefix,
		Queue:      s.Use(n.IngestQueue),
		Source:     cfg.Messaging.Source,
		Inbox:      s.Use(n.Inbox),
		Events:     s.Use(n.Runtime).Recorder,
		Gate:       s.Use(n.Gate),
	}), nil
}

func (n *Nodes) newIngestReader(s *graph.Scope) (*ingest.Reader, error) {
	if service := s.Use(n.Ingest); service != nil {
		return service.Reader, nil
	}
	return ingest.NewReader(s.Use(n.SQL), s.Use(n.Items), s.Use(n.Config).Ingest.Profile), nil
}

func (n *Nodes) newSearch(s *graph.Scope) (*search.Service, error) {
	cfg := s.Use(n.Config).Search
	return search.New(s.Use(n.SQL), s.Use(n.Items), s.Use(n.Embedder), s.Use(n.Logger), search.Options{
		RRFK:          *cfg.RRFK,
		Candidates:    *cfg.Candidates,
		EFSearch:      *cfg.EFSearch,
		IterativeScan: cfg.IterativeScan,
		DefaultSize:   *cfg.DefaultSize,
		MaxSize:       *cfg.MaxSize,
	}), nil
}

const saidLimit = 5 * time.Second

func (n *Nodes) newChat(s *graph.Scope) (*chat.Service, error) {
	cfg := s.Use(n.Config)
	return chat.New(s.Use(n.SQL), s.Use(n.Contexts), s.Use(n.Items), s.Use(n.Search), s.Use(n.Runtime).Recorder, s.Use(n.Broker), chat.Options{
		ReadTextCap:    *cfg.Agent.ReadTextCap,
		ExtractTextCap: *cfg.Agent.ExtractTextCap,
		EventTextCap:   *cfg.Agent.EventTextCap,
		SaidLimit:      saidLimit,
		Reads:          cfg.Reads.Limits(),
		Agent:          s.Use(n.Agent),
		Model:          cfg.Agent.Model,
		Instructions:   cfg.Agent.SystemPrompt,
		MaxCalls:       *cfg.Agent.MaxCalls,
		MaxSubagents:   *cfg.Agent.MaxSubagents,
		Lease:          cfg.Agent.Lease.Duration(),
	}), nil
}

func (n *Nodes) newEvents(s *graph.Scope) (*events.Service, error) {
	cfg := s.Use(n.Config)
	opts := events.Options{Prefix: cfg.NATS.Prefix, MaxReads: *cfg.Events.MaxReads, Items: itemContent{items: s.Use(n.Items)}}
	if jobs := s.Use(n.BunreiJobs); jobs != nil {
		opts.Jobs = &events.Jobs{Stream: jobs, Prefix: cfg.Bunrei.NATS.Prefix, Profile: cfg.Ingest.Profile}
	}
	return events.New(s.Use(n.SQL), s.Use(n.Broker), opts), nil
}

type itemContent struct {
	items *items.Service
}

func (c itemContent) Content(ctx context.Context, id string) (string, bool, error) {
	item, err := c.items.Find(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return item.SHA256, true, nil
}

type queryEmbedder struct {
	client *ai.Client
	model  string
}

func (e queryEmbedder) Embed(ctx context.Context, text string) ([]float32, error) {
	reply, err := e.client.Embed(ctx, &ai.EmbeddingRequest{Model: e.model, Input: []string{text}, InputType: ai.InputNone})
	if err != nil {
		return nil, err
	}
	return reply.Vectors[0], nil
}

func (n *Nodes) newEmbedder(s *graph.Scope) (search.Embedder, error) {
	client := s.Use(n.Embedding)
	if client == nil {
		return nil, nil
	}
	return queryEmbedder{client: client, model: s.Use(n.Config).Embedding.Model}, nil
}

func mountAPI(s *graph.Scope, n *Nodes) *web.Group {
	api := web.NewGroup(apiPrefix)
	cfg := s.Use(n.Config)
	logger := s.Use(n.Logger)
	reads := cfg.Reads.Limits()
	reads.Cursor = true
	itemService := s.Use(n.Items)
	transfer := cfg.Server.Transfer(*cfg.Uploads.MaxAppendSize)
	api.Mount(contexts.Routes(s.Use(n.Contexts), reads, logger))
	api.Mount(items.Routes(itemService, reads, transfer, cfg.Server.Transfer(math.MaxInt64), logger))
	api.Mount(items.ReferenceRoutes(itemService, reads, logger))
	api.Mount(ingest.StoryRoutes(s.Use(n.IngestReader), logger))
	if ingestService := s.Use(n.Ingest); ingestService != nil {
		api.Mount(ingest.Routes(ingestService, logger))
	}
	api.Mount(search.Routes(s.Use(n.Search), logger))
	api.Mount(chat.Routes(s.Use(n.Chat), reads, cfg.Server.EventStream(web.EventStreamOptions{}), itemsPath, logger))
	api.Mount(chat.SessionRoutes(s.Use(n.Chat), reads, logger))
	api.Mount(chat.ToolRoutes(s.Use(n.Chat), logger))
	api.Mount(events.Routes(s.Use(n.Events), cfg.Server.EventStream(web.EventStreamOptions{}), logger))
	api.Mount(upload.Handler{
		Store:    s.Use(n.Uploads),
		Transfer: transfer,
		Lifetime: cfg.Uploads.Lifetime.Duration(),
		Complete: items.Completion(itemService, itemsPath),
		Logger:   logger,
	}.Routes(uploadsPrefix))
	return api
}
