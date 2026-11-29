#!/usr/bin/env bash
# The check's client step: the web client's own build, into web/dist/, which the service embeds,
# then its own check, each through web's mise tasks.
# See architecture/standards/go-elemental/principles/release-and-ci.md
set -eu
cd "$(dirname "$0")/../.."
mise -C web run build
mise -C web run check
