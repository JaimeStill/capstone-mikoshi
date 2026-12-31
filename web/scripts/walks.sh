#!/usr/bin/env bash
# mise run walks [walks] [first seed]: random walks of the client (test/walks/run.ts) in the pinned
# chrome-headless-shell.
# See README.md
set -euo pipefail
cd "$(dirname "$0")/.."
scripts/preflight.sh browser
BROWSER_EXECUTABLE=$(mise which chrome-headless-shell) exec node test/walks/run.ts "$@"
