# Mikoshi's service image: the server, the web client's build embedded in it, and the base
# configuration.
# See architecture/standards/go-elemental/principles/release-and-ci.md
FROM --platform=$BUILDPLATFORM node:26.14.0-trixie-slim AS client
ARG PNPM_VERSION=12.25.1
RUN npm install -g pnpm@$PNPM_VERSION
WORKDIR /src/web
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
RUN scripts/preflight.sh && pnpm exec vite build

FROM --platform=$BUILDPLATFORM golang:1.27.4-trixie AS build
ARG TARGETOS TARGETARCH
WORKDIR /src/mikoshi
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=client /src/web/dist ./web/dist
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags=-s -o /out/server ./cmd/server

FROM debian:13.8-slim
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
RUN groupadd --gid 10001 mikoshi \
    && useradd --uid 10001 --gid mikoshi --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin mikoshi
WORKDIR /app
COPY config.json ./
COPY --from=build /out/server /usr/local/bin/mikoshi
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/mikoshi"]
