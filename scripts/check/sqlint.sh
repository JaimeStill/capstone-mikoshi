#!/usr/bin/env bash
# The check's sqlint step: sqlint holds the module's SQL statement files to sqlint.toml, with
# GOWORK=off, writing nothing.
# See docs/stack.md
set -eu
cd "$(dirname "$0")/../.."
export GOWORK=off
echo "check: sqlint"
go tool sqlint
