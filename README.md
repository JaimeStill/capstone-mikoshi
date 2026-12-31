# Mikoshi

capstone.data-intelligence's knowledge service: a hierarchy of data contexts over files, records,
and analyses, with hybrid search, context-bound AI chat and analyses, and a live view of every
signal crossing the architecture.

Generated from [go-web-sdk-template](https://github.com/standards-lab/go-web-sdk-template). The
capstone's architecture is in the coordinator, `standards-lab/context/data-intelligence.md`; this
repository's working context is [`context/README.md`](context/README.md).

## Getting started

[mise](https://mise.jdx.dev/) provisions the toolchain and runs the tasks:

```sh
mise trust && mise install
mise -C web install && mise -C web run install
cp secrets.example.json secrets.json
mise run stack:up
mise run serve
```

The service needs its development stack: `stack:up` starts PostgreSQL, SeaweedFS, NATS, and
Bunrei ([Database](#database)), and startup fails, naming the node, when one can't be reached.
`serve` builds the web client in [`web/`](web/README.md) first; the service embeds it and
serves its shell at `/`. The service logs `server ready` on `localhost:8080` (the `local` overlay
binds loopback and runs debug logging). From a second shell:

```sh
curl localhost:8080/healthz   # 200 {"status":"ok"}
curl localhost:8080/readyz    # 200 {"status":"ready","checks":[...]}
```

Ctrl-C drains in-flight requests and exits with `server stopped`.

## Tasks

Each task wraps a plain command, so the repository works without mise. The multi-line tasks are
file tasks in [`mise-tasks/`](mise-tasks/). An agent (`MISE_ENV=agent`) also has `test`,
`vet`, `lint`, and a `check:<step>` task for each step script in `scripts/check/`:

| Task | Command | What it does |
|------|---------|--------------|
| `mise run check` | `mise -C web run build`, `mise -C web run check`, then build, vet, `gofmt -l`, `go fix -diff`, `go mod tidy -diff`, `go test -race`, `golangci-lint run`, `go tool sqlint`, `lint-context`, `lint-references`, `scripts/check/secrets.sh` | The check, as CI runs it, through the step scripts in `scripts/check/`; it writes only the client's build, `web/dist/` |
| `mise run currency` | `bash scripts/currency.sh report`, then `mise -C web run currency` | Report each trailing pin, held ones with reasons; exit 0 when only held pins trail |
| `mise run upgrade` | `bash scripts/currency.sh upgrade` | Move every trailing pin but held ones and the client's |
| `mise run build` | `go build -o bin/ ./...` | Build the commands into the git-ignored `bin/` |
| `mise run image:build` | `docker buildx build --load -t capstone-mikoshi:local .` | Build the [service image](docs/image.md) |
| `mise run serve` | `go run ./cmd/server` | Run the service locally, after `client:build`, with the gateway key ([Secrets](#secrets)) |
| `mise run integration` | `docker compose up -d --wait --build postgres-integration seaweedfs-integration nats-integration`, `go test -race -count=1 -tags integration ./integration/` | Start the integration stack, run the integration tier against the built service, and tear the stack down, after `client:build` |
| `mise run stack:up` | `docker compose up -d --wait --build` | Build and start the development stack and wait until it is healthy |
| `mise run stack:down` | `docker compose down` | Stop the development stack, keeping its volumes |
| `mise run stack:reset` | `docker compose down -v` | Stop the development stack and drop its volumes |
| `mise run client:build` | `mise -C web run build` | Build the web client into `web/dist/`, which the service embeds |
| `mise run client:check` | `mise -C web run check` | Run the web client's own check ([`web/`](web/README.md)) |
| `mise run dev` | `air` | Rebuild the client, then the service, and restart it on each change (`.air.toml`) |
| `mise run fmt` | `gofmt -w .` | Format the source |
| `mise run tidy` | `go mod tidy` | Reconcile module requirements |

## Testing

[Testing](docs/testing.md) covers the unit tier, which every pull request runs, and the integration
tier, which `mise run integration` runs against the built service.

## Database

Mikoshi runs on PostgreSQL 19 with pgvector, built from
[`compose/postgres/Dockerfile`](compose/postgres/Dockerfile). The development stack in
[`compose.yml`](compose.yml) runs it on `127.0.0.1:5440`, beside SeaweedFS's S3 gateway on
`127.0.0.1:8336` and NATS on `127.0.0.1:4228` ([Stack](docs/stack.md)), each with its data in a
named volume. `stack:up` starts the stack, `stack:down` stops it, and `stack:reset` also drops the
volumes.

`POSTGRES_PORT` moves the port. The local overlay points the service at `127.0.0.1:5440`, so a
moved port needs `MIKOSHI_DATABASE_PORT` too.

The service reads the `database` configuration block: `host`, `port`, `name`, `user`,
`password`, the pool's limits, and the connection `options`. `config.json` names the `app`
database and user with `sslmode=disable`, and `config.local.json` adds the loopback host and
port. The password is never in a committed file: copy `secrets.example.json` to the gitignored
`secrets.json`, which holds the development stack's password, or set `MIKOSHI_DATABASE_PASSWORD`.

At startup the schema admin service installs pgvector at the version the image offers and
applies the migrations in [`data/migrations`](data/migrations); `/readyz` reports the schema
check. [Admin](docs/admin.md) covers the `/admin/database` mount, and [Stack](docs/stack.md)
covers which packages may use pgvector and what a move to another engine changes.

## Secrets

[Secrets](docs/secrets.md) covers the age-encrypted [`fnox.toml`](fnox.toml), whose gateway key
`serve`, `dev`, and `integration` pass as the embedding and agent tokens.

## Configuration

Configuration layers in a fixed precedence, later sources winning:

1. `config.json` — the base file, every knob at its default.
2. `config.<MIKOSHI_ENV>.json` — the environment overlay; `mise.toml` sets `MIKOSHI_ENV=local`, which
   activates the committed `config.local.json` (loopback host, debug logging).
3. `secrets.json`, `secrets.<MIKOSHI_ENV>.json` — gitignored secret layers.
4. `MIKOSHI_*` environment variables — the final override:
   - `MIKOSHI_LOG_LEVEL`, `MIKOSHI_LOG_FORMAT`
   - `MIKOSHI_SERVER_HOST`, `MIKOSHI_SERVER_PORT`, the four server timeout variables, and
     `MIKOSHI_SERVER_TRANSFER_RATE`
   - `MIKOSHI_DATABASE_HOST`, `MIKOSHI_DATABASE_PORT`, `MIKOSHI_DATABASE_NAME`,
     `MIKOSHI_DATABASE_USER`, `MIKOSHI_DATABASE_PASSWORD`, and the pool's variables
     ([Database](#database))
   - go-storage's `MIKOSHI_STORAGE_*` variables
   - `MIKOSHI_MESSAGING_*` and `MIKOSHI_NATS_*` ([Stack](docs/stack.md#messaging))
   - `MIKOSHI_READS_DEFAULT_SIZE`, `MIKOSHI_READS_MAX_SIZE`
   - `MIKOSHI_UPLOADS_LIFETIME`, `MIKOSHI_UPLOADS_MAX_APPEND_SIZE`
   - `MIKOSHI_SWEEP_<RECLAIMER>_<FIELD>` ([Items](docs/items.md#reclamation))
   - `MIKOSHI_SEARCH_<FIELD>` and `MIKOSHI_EMBEDDING_<FIELD>` ([Search](docs/search.md#configuration))
   - `MIKOSHI_AGENT_<FIELD>` ([Chat](docs/chat.md#configuration))
   - `MIKOSHI_EVENTS_MAX_READS` ([Events](docs/events.md#configuration))
   - `MIKOSHI_INGEST_<FIELD>` and `MIKOSHI_BUNREI_<FIELD>` ([Ingest](docs/ingest.md#configuration))
   - `MIKOSHI_SHUTDOWN_TIMEOUT`

Every file is optional: a deployment can run on the base file and environment variables, or on
environment variables alone. Each file present decodes strictly: a key the `Config` types do not
declare fails the load.

## Building out the service

The composition root, `internal/app`, has one file per architecture layer, and those files are
the build points. [Building out the service](docs/building-out.md) covers how the layer files
define and mount their nodes, and walks through adding each kind of service, a reactor,
middleware, and configuration.
[Contexts](docs/contexts.md) covers the context tree, `/api/contexts`.
[Items](docs/items.md) covers uploads, records, blobs, and references.
[Ingest](docs/ingest.md) covers ingest through Bunrei.
[Search](docs/search.md) covers hybrid search, `/api/contexts/{id}/search`.
[Chat](docs/chat.md) covers the chat under `/api/contexts/{id}/sessions`, its agent loop, and
the ingress rules.
[Events](docs/events.md) covers the event relay, `/api/events`.

## Known limits

- **A browser can send a request twice.** Chrome was seen to repeat one press when a connection that it
  reused closed with no answer. The service takes a repeated message for a second one. It refuses a
  repeated decision on an agent's call, because the call no longer waits.
- **The service doesn't say how many chats go with a deleted context.** Its delete checks only the
  number of contexts beneath. The client counts the chats before it asks, but one begun after its last
  count is deleted without being mentioned.
- **An ingest left `pending` or `running` can't be retried.** Only one that ended `failed`,
  `cancelled`, or `incomplete` can ([Retry](docs/ingest.md#retry)).
- **There is no sign-in.** Anyone who can reach the service can read, change, and delete everything in
  it, and use its [database administration](docs/admin.md).

## Not built

- **A context's activity:** a log of what happened in a context, and an event stream limited to one.
- **Newest first:** a context's files are listed only in the order they were added to Mikoshi.
- **A field that names the call that can't be approved.** The API's refusal names it only in its
  text, which the client searches for the words "can't be approved".
- **Refusals that say "chat".** The service's say "session", its API's word for one, where the client
  says "chat".
- **Context usage:** how much of the model's context window a chat has used.
- **One place for tools in a narrow window:** the contexts and a view's actions open from separate
  buttons.
- **A stored system prompt for the chat's agent.** The prompt comes from the configuration alone.
- **Changing the embedding model:** embedding everything again under a new model while search goes on
  with the old one, and going back.
- **Standing analyses:** analyses that run again when their context changes, and keep each version.
- **Lineage:** the walk from a citation back through each processing step to the source file's bytes.
- **An administration screen** in the client, for the prompts and the embedding models.
- **External connectors:** reaching other platforms, such as Git, SharePoint, or a database, over the
  Model Context Protocol (MCP), to search them or take in their content.
