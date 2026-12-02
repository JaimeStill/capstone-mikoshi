# Changelog

All notable changes to Mikoshi's service image (`ghcr.io/jaimestill/capstone-mikoshi`) are
documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
the image adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Each `image/v*`
tag publishes the image for linux/amd64 only, built from the repository's root `Dockerfile`.

## [Unreleased]

## [v0.1.0] - 2026-12-01

### Added

- The service image, self-contained: Mikoshi's server with the web client's build embedded in it,
  and the base `config.json`, on Debian 13's (trixie's) slim image, running as the non-root user
  `mikoshi`, uid and gid 10001, and listening on port 8080. It bakes in no overlay or secrets
  file; a deployment configures it through `MIKOSHI_*` environment variables.
- The tags `0.1.0`, `0.1`, and `latest`.

[Unreleased]: https://github.com/JaimeStill/capstone-mikoshi/compare/image/v0.1.0...HEAD
[v0.1.0]: https://github.com/JaimeStill/capstone-mikoshi/releases/tag/image/v0.1.0
