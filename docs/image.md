# The service image

The root [`Dockerfile`](../Dockerfile) builds Mikoshi's service image, self-contained: the server,
with the web client's build embedded in it, and the base `config.json`, on Debian 13's (trixie's)
slim image. One stage builds the client in [`web/`](../web/README.md) as its own build does, a
second builds `cmd/server` with that build embedded, and the last copies the server, the base
configuration, and the CA bundle into the slim image. The image holds no other tool.

The Dockerfile pins the node, Go, and Debian images, and copies the pnpm version from
[`web/mise.toml`](../web/mise.toml). `mise run currency` reports each image behind its latest and a
pnpm version that differs from the web client's pin, and `mise run upgrade` raises the images and
copies the pin.

## Building and testing it

`mise run image:build` builds the image for the host's platform as `capstone-mikoshi:local`, and
`mise run image` builds it and runs the image tier against it.

### The image tier

The image tier starts the integration stack's PostgreSQL, SeaweedFS, and NATS as the compose
project `mikoshi-image`, on ports of its own (NATS on 4232, PostgreSQL on 5446, the SeaweedFS S3
gateway on 8341), and runs the image as a container on the host's network on port 8098, pointed at
the stack through `MIKOSHI_*` variables. It passes when `/readyz` answers 200 within a minute and
`/` serves the client's HTML shell. On a failure it prints the container's and the stack's logs,
and it always removes the container and tears the stack down. CI runs it on push to main and on
demand, as it runs the integration tier.

## Publishing it

Each `image/v*` tag, `image/v0.1.0` and on, publishes the image to
`ghcr.io/jaimestill/capstone-mikoshi` for linux/amd64 only, and cuts a GitHub release from the
image's own [changelog](../image/CHANGELOG.md). The release workflow tags the image with the
version, such as `0.1.0`, and, unless the version is a prerelease, with its major and minor,
`0.1`, and `latest`. Runs for the same tag are serialized, and a tag without the `image/` prefix
releases nothing: a plain `vX.Y.Z` tag is the Go module's.

A release is cut by pushing its `image/v*` tag on a commit of main whose CI run has passed, after
the changelog's `[Unreleased]` section has moved under the version's heading.

## Running it

The image runs as the non-root user `mikoshi`, uid and gid 10001, from `/app`, and listens on
port 8080. Its entrypoint is the server, with no arguments.

### Probes

Consumers probe `/readyz` for readiness, and `/healthz` for liveness. The image declares no
`HEALTHCHECK`, since Debian's slim image holds no tool to probe with; a consumer's own Dockerfile
or orchestrator adds one.

### Configuration and secrets

The base [`config.json`](../config.json) is baked in at `/app/config.json`, and no overlay or
secrets file is. A deployment supplies the rest through `MIKOSHI_*` environment variables, as the
[README](../README.md#configuration) lists them:

- NATS with JetStream: `MIKOSHI_NATS_URL`, and `MIKOSHI_INGEST_NATS_QUEUE_URL` and
  `MIKOSHI_BUNREI_NATS_URL` for ingest's work queue and Bunrei's job stream
  ([Stack](stack.md#messaging)), and, for a server that requires them, each connection's
  credentials: `MIKOSHI_NATS_USER` and `MIKOSHI_NATS_PASSWORD`, `MIKOSHI_NATS_TOKEN`, or
  `MIKOSHI_NATS_CREDS_FILE`, and the same under `MIKOSHI_INGEST_NATS_QUEUE_` and
  `MIKOSHI_BUNREI_NATS_`;
- PostgreSQL with pgvector: `MIKOSHI_DATABASE_HOST`, `MIKOSHI_DATABASE_PORT`, and the password,
  `MIKOSHI_DATABASE_PASSWORD` ([Database](../README.md#database));
- an S3 bucket: `MIKOSHI_STORAGE_ENDPOINT`, `MIKOSHI_STORAGE_ACCOUNT`, and the key,
  `MIKOSHI_STORAGE_KEY`;
- optionally, Bunrei, through `MIKOSHI_BUNREI_BASE_URL`, without which ingest is off
  ([Ingest](ingest.md#configuration));
- optionally, the model gateway, through `MIKOSHI_EMBEDDING_BASE_URL` and
  `MIKOSHI_EMBEDDING_TOKEN` for search's embeddings and `MIKOSHI_AGENT_BASE_URL` and
  `MIKOSHI_AGENT_TOKEN` for the chat's agent ([Search](search.md#configuration),
  [Chat](chat.md#configuration)).

Startup fails, naming the node, when NATS, PostgreSQL, or the bucket can't be reached; the
gateway's endpoints join no readiness check.
