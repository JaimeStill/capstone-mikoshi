package app

import (
	"context"
	"io"
	"io/fs"
	"log/slog"
	"net/http"

	"github.com/JaimeStill/capstone-bunrei/client"
	ai "github.com/standards-lab/go-ai"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/graph"
	"github.com/standards-lab/go-core/lifecycle"
	"github.com/standards-lab/go-core/reactor"
	"github.com/standards-lab/go-database"
	"github.com/standards-lab/go-database/sweep"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/inbox"
	"github.com/standards-lab/go-messaging/nats"
	"github.com/standards-lab/go-storage"
	"github.com/standards-lab/go-web-sdk"

	"github.com/JaimeStill/capstone-mikoshi/data"
	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/events"
	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/domain/search"
	"github.com/JaimeStill/capstone-mikoshi/domain/uploads"
	"github.com/JaimeStill/capstone-mikoshi/internal/config"
)

// App is the application layer: the dependency graph that describes the
// service and the [Nodes] that name its parts.
type App struct {
	graph *graph.Graph
	nodes Nodes
	ran   bool
}

// JobStream is Bunrei's job stream as the bunrei jobs node binds it: the
// Journal ingest follows each job's subject on, and the History whose Info
// ingest records the stream's creation time from and the events relay
// reads the whole stream through, one NATS broker for both.
type JobStream interface {
	messaging.Journal
	messaging.History
}

// Nodes is the App's graph, one handle per node: the single description of
// what the service is composed of. Each layer file's define function fills
// its own part of one Nodes value, and its constructors read the lower
// layers' nodes from that same value. Each field's node or group is named
// for the field, its words lowercased and spaced, so LifecycleConfig holds
// "lifecycle config", the name the lifecycle labels its errors with; the
// field names the node, and no comment repeats it.
type Nodes struct {
	// The App's inputs (app.go): the configuration and the logger's
	// writer New was given, each the same value in every Build.
	Config *graph.Node[*config.Config]
	Writer *graph.Node[io.Writer]

	// Infrastructure (infrastructure.go): the database is the PostgreSQL
	// pool, opened through go-database's provider; the storage is the
	// object store, go-storage's Store over its s3 provider; the broker is
	// go-messaging's NATS JetStream broker, the owner of Mikoshi's stream;
	// the sql node is the pool's session grouped with the pattern catalog,
	// the database as the admin service and the domains see it; the
	// embedding is go-ai's client of the embedding endpoint, and the agent
	// its client of the agent endpoint the chat answers through, each nil
	// when none is configured and joining no readiness check; the bunrei
	// node is the client of Bunrei's API that ingest submits content
	// through, nil when the bunrei block names no base URL, which turns
	// ingest off; the bunrei jobs node is go-messaging's NATS broker bound
	// to Bunrei's job stream as a consumer, never its owner, the journal
	// ingest follows each job's subject on and the history the events
	// relay reads the stream through, and the ingest queue is
	// go-messaging's NATS work queue of the follows, on a stream Mikoshi
	// owns, each nil when ingest is off; the inbox is go-messaging's inbox
	// over its Postgres statements, which the follows claim Bunrei's job
	// events in.
	LifecycleConfig *graph.Node[lifecycle.Config]
	Logger          *graph.Node[*slog.Logger]
	Database        *graph.Node[*database.DB]
	Storage         *graph.Node[*storage.Store]
	Broker          *graph.Node[*nats.Broker]
	SQL             *graph.Node[*data.Database]
	Embedding       *graph.Node[*ai.Client]
	Agent           *graph.Node[*ai.Client]
	Bunrei          *graph.Node[*client.Client]
	BunreiJobs      *graph.Node[JobStream]
	IngestQueue     *graph.Node[messaging.Queue]
	Inbox           *graph.Node[*inbox.Inbox]

	// Admin (admin.go): the gate is the process's quiesce gate, which the
	// schema-changing admin verbs hold exclusively; the schema is
	// go-database's admin service over the pool, which migrates the
	// messaging set and Mikoshi's own above it and reconciles its pgvector
	// declaration at startup, then prepares every registered statement and
	// the messaging set's, and reports the schema's readiness.
	Gate   *graph.Node[*reactor.Gate]
	Schema *graph.Node[*Schema]

	// Domain (domain.go): the contexts service, the context tree; the
	// uploads service, the resumable uploads in progress; the items
	// service, the items and the blobs they name; the embedder, the
	// search's query embedder over the embedding client, nil when none is
	// configured; the search service, hybrid search over the chunks of a
	// context's items; and the chat service, the chat sessions of a
	// context, the agent loop's session store, and the answers to a
	// person's messages through the agent client; the ingest service, the
	// submission of each new content to Bunrei and the ingest records, nil
	// when ingest is off; the ingest reader, which reads what happened to an
	// item's content whether ingest is on, the ingest service's own, or off;
	// and the events service, the relay of the broker's
	// stream, merged with the events of Mikoshi's jobs in Bunrei's job
	// stream while ingest is on, to its readers.
	Contexts     *graph.Node[*contexts.Service]
	Uploads      *graph.Node[*uploads.Service]
	Items        *graph.Node[*items.Service]
	Embedder     *graph.Node[search.Embedder]
	Search       *graph.Node[*search.Service]
	Chat         *graph.Node[*chat.Service]
	Ingest       *graph.Node[*ingest.Service]
	IngestReader *graph.Node[*ingest.Reader]
	Events       *graph.Node[*events.Service]

	// Reactors (reactors.go): the group each reactor joins with graph.In.
	// A reactor is reached by no Use, so the group is one of [App.Roots],
	// and the server orders itself after it so it stays the top layer.
	// The sweeper is go-database's sweeper, which runs the domains'
	// reclaimers and the outbox's and the inbox's retentions, each on its
	// policy from the configuration's sweep block. The runtime is
	// go-messaging's Runtime over the broker, whose Recorder stamps the
	// layer on every event a domain emits; it is no reactor itself, but
	// builds the relay, the reactor that publishes the committed outbox
	// rows to the broker. The ingest submitter is the durable consumer of
	// mikoshi.item.created that hands each created item's content to the
	// ingest service's submission, with no member when ingest is off. The
	// follow runtime is a second go-messaging Runtime over the broker that
	// holds no gate, since a follow lasts as long as its job and the
	// ingest service holds the gate for each job event's transaction
	// instead; it builds the ingest followers, the ingest block's
	// followers count of workers on the ingest queue, each running one
	// job's follow at a time, and the ingest exhauster, one dead-letter
	// worker on the ingest queue's dead-letter subject, which hands off or
	// ends the ingest of each follow that failed its final attempt, each
	// with no member when ingest is off.
	Reactors        *graph.Group
	Sweeper         *graph.Node[*sweep.Sweeper]
	Runtime         *graph.Node[*messaging.Runtime]
	Relay           *graph.Node[*reactor.Reactor[event.Event]]
	IngestSubmitter *graph.Node[Members]
	FollowRuntime   *graph.Node[*messaging.Runtime]
	IngestFollowers *graph.Node[Members]
	IngestExhauster *graph.Node[Members]

	// The request edge (server.go).
	Readiness *graph.Node[*lifecycle.Readiness]
	Router    *graph.Node[*web.Router]
	Server    *graph.Node[*web.Server]

	// The web client (client.go): the build it serves and its handler.
	Dist   *graph.Node[fs.FS]
	Client *graph.Node[http.Handler]
}

// New describes the graph over cfg and a writer for the service's logger,
// and returns the App. It is cold: it constructs nothing and cannot fail;
// [App.Run] builds. cfg and w are fixed-value nodes, the config node and
// the writer node, which the layers reach with Use like any other; then
// each layer file describes its nodes, lowest first, so every handle a
// Define line orders after is already defined.
func New(cfg *config.Config, w io.Writer) *App {
	a := &App{graph: graph.New()}
	a.nodes.Config = a.graph.Value("config", cfg)
	a.nodes.Writer = a.graph.Value("writer", w)
	defineInfrastructure(a.graph, &a.nodes)
	defineAdmin(a.graph, &a.nodes)
	defineDomain(a.graph, &a.nodes)
	defineReactors(a.graph, &a.nodes)
	defineClient(a.graph, &a.nodes)
	defineServer(a.graph, &a.nodes)
	return a
}

// Graph returns the graph Run builds from, as [New] described it. The
// service itself never calls it; it is published so a caller can, before
// Run, observe what the Build constructs with graph.Graph.Observe, or
// Replace a node's constructor with a substitute.
func (a *App) Graph() *graph.Graph { return a.graph }

// Nodes returns a handle on each of a's graph nodes, for a caller's Replace
// or Observe.
func (a *App) Nodes() Nodes { return a.nodes }

// Roots returns the service's root set, the nodes a Build of the whole
// service starts from: the server, which reaches the router, the
// readiness, the domain services, the admin mount's schema and gate, the
// sql node, the database, the logger, the writer node, and the config
// node through its Uses and theirs, the storage among them through the
// items service; and the reactors group, whose members no Use reaches.
// [App.Run] builds this set plus the lifecycle config node the Coordinator
// is configured from.
func (a *App) Roots() []graph.Ref {
	n := a.nodes
	return []graph.Ref{n.Server, n.Reactors}
}

// Run runs the service as a web.Service over [App.Roots] until ctx ends,
// and returns the process exit code. It builds the root set and the
// lifecycle config node and hands the System to a lifecycle Coordinator
// configured from that node. Once the server has bound, it logs "server
// ready" with the bound address. It logs "server stopped" and returns 0
// after a clean drain, or logs "service failed" with the error, which
// names the failing node, and returns 1 on a startup, runtime, or shutdown
// failure. A Build failure is written to stderr instead, as "service
// failed: " and the error, since the logger node may be what failed. An
// App runs once: a second Run panics before it builds anything.
func (a *App) Run(ctx context.Context, stderr io.Writer) int {
	if a.ran {
		panic("app: Run called twice; an App runs once")
	}
	a.ran = true

	n := a.nodes
	return web.Service{
		Graph:           a.graph,
		LifecycleConfig: n.LifecycleConfig,
		Logger:          n.Logger,
		Server:          n.Server,
		Roots:           a.Roots(),
	}.Run(ctx, stderr)
}
