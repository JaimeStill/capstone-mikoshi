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
| `mise run currency` | `bash scripts/currency.sh report` | Report the tools, Go version, requirements, action pins, image tags, and Dockerfile pins behind their latest; the client's report is `mise -C web run currency` |
| `mise run upgrade` | `bash scripts/currency.sh upgrade` | Move every trailing pin `currency` reports |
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

Tests run in two tiers. The unit tier, `go test -race ./...`, is hermetic, touching no service,
network, or disk, and runs on every pull request. The integration tier is the `integration` package:
an untagged harness that builds `cmd/server` once, runs it as a subprocess configured by `MIKOSHI_*`
variables on a port it reserved, and drives it through its HTTP surface with go-core's
`process/processtest` and go-web-sdk's `webtest`. Under the `integration` build tag, its suite
asserts the service's behavior through its API. The tier runs below the per-PR rate by design
([Integration](#integration)), and a release is cut only from a main whose run has passed.

Tests are black-box, driving the exported API. Each package's unit tests live in `<pkg>/test/`, in
the `_test` package golangci-lint's `testpackage` requires, and `internal/app`'s fixtures are in the
internal [`apptest`](internal/app/apptest/doc.go) package. No package has a white-box
`export_test.go`, and `cmd/server` has no unit tests; the integration tier runs it
(`architecture/standards/go-elemental/principles/tests-and-docs.md`).

`internal/app`'s graph tests check the composition itself. Each `Nodes` field names its node
(go-core's `graphtest.CheckNames`). A Build of the root set, `App.Roots` plus the lifecycle
configuration node, builds exactly what `Run` builds; in it the server is alone in the top layer,
a reactor sits below the server by its membership of the reactors group alone, and no order
between nodes is dropped but one: the server's order after the reactors group, while the group
is empty. Each check is shown failing on a fixture that breaks it, with the layer table.

The suite asserts the baseline: boot, both probes, the drain, startup failing when the database
can't be reached, and, through `integration.Run`, a bad `MIKOSHI_*` value failing the configuration
load. The client's cases assert the shell at `/` and at a deep link, a built asset's caching, a
missing asset's 404 problem, and that the probes and `/api/` are not answered by the shell. The
admin and schema cases assert the migrated schema, pgvector's status, the reset to `empty`, space
1's index serving a nearest-neighbour query, and a wrong-dimension vector refused in space 1.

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

## Integration

`mise run integration` runs the integration tier on a developer's machine, and CI's integration
job runs the same task on push to main and on demand. The task:

1. starts PostgreSQL on `127.0.0.1:5441`, SeaweedFS on `8337`, and NATS on `4229`, under the
   `integration` compose profile, as the isolated compose project `mikoshi-integration`, with
   their data on tmpfs;
2. runs the suite, where each test makes its own empty throwaway database on the server
   `MIKOSHI_INTEGRATION_DSN` names, and points the service at it, the gateway
   `MIKOSHI_INTEGRATION_STORAGE` names, and the NATS server `MIKOSHI_INTEGRATION_NATS` names;
3. runs the live tests that `MIKOSHI_INTEGRATION_EMBEDDING`, `MIKOSHI_INTEGRATION_AGENT`
   ([Secrets](docs/secrets.md)), and `MIKOSHI_INTEGRATION_BUNREI` ([Ingest](docs/ingest.md#testing))
   enable;
4. prints the stack's logs if the run fails, and tears the stack down.

`POSTGRES_PORT` moves the integration port too, and `MIKOSHI_INTEGRATION_DSN` follows it. The
integration stack never touches the development stack or its volume.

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
