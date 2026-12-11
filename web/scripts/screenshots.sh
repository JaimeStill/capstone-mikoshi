#!/usr/bin/env bash
# mise run screenshots: web-tooling's web-screenshots over scripts/screenshots.config.ts in the
# pinned chrome-headless-shell, into screenshots/ by default, every profile --all lists unless a
# facet flag names one; the arguments pass through after the defaults, so --output or --dir given
# replaces them.
# See README.md
set -euo pipefail
cd "$(dirname "$0")/.."
scripts/preflight.sh browser
defaults=(--output directory --dir screenshots)
profile=(--all)
for arg in "$@"; do
  case "$arg" in
    --all | --palette | --palette=* | --space | --space=* | --type | --type=*) profile=() ;;
  esac
done
BROWSER_EXECUTABLE=$(mise which chrome-headless-shell) exec pnpm exec web-screenshots \
  scripts/screenshots.config.ts "${defaults[@]}" ${profile[@]+"${profile[@]}"} "$@"
