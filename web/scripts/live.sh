#!/usr/bin/env bash
# mise run live: the live tier, the demo walk in test/live/, in the pinned chrome-headless-shell
# against the Mikoshi MIKOSHI_URL names, http://localhost:8080 when it is set but empty; the walk
# skips when MIKOSHI_URL is unset. The check never runs it.
# See README.md
set -euo pipefail
cd "$(dirname "$0")/.."
scripts/preflight.sh browser
BROWSER_EXECUTABLE=$(mise which chrome-headless-shell) node --test 'test/live/*.test.ts'
