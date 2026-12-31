#!/usr/bin/env bash
# mise run fonts: the browser tier in DejaVu and in Liberation (scripts/fonts.ts), in the pinned
# chrome-headless-shell; the arguments are the test files, every one when none is given.
# See README.md
set -euo pipefail
cd "$(dirname "$0")/.."
scripts/preflight.sh browser
if ! command -v fc-match >/dev/null; then
  echo "fonts: this system has no fontconfig; install it" >&2
  exit 1
fi
BROWSER_EXECUTABLE=$(mise which chrome-headless-shell) \
  DEJAVU_FONTS=$(mise where http:dejavu-fonts 2>/dev/null || true) exec node scripts/fonts.ts "$@"
