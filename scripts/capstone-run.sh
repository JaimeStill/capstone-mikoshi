#!/usr/bin/env bash
# capstone-run runs one of capstone-data-intelligence's mise tasks in its checkout, under that
# checkout's own tools; the dataset and dataset:live tasks call it. The checkout is the one
# CAPSTONE_ROOT names, or capstone-data-intelligence beside this repository; it fails naming the
# path it looked for when no checkout is there. The task talks to the Mikoshi at MIKOSHI_URL,
# http://127.0.0.1:8080 unless set, whatever the checkout's default. The task runs in the
# checkout, so a relative path among the arguments resolves against it.
#
# usage: scripts/capstone-run.sh <task> [args...]
# See docs/stack.md
set -euo pipefail
cd "$(dirname "$0")/.."

root=${CAPSTONE_ROOT:-$(cd .. && pwd -P)/capstone-data-intelligence}
if [[ ! -f $root/mise.toml ]]; then
  echo "no capstone-data-intelligence checkout at $root; clone it there, or set CAPSTONE_ROOT" >&2
  exit 1
fi
export MIKOSHI_URL=${MIKOSHI_URL:-http://127.0.0.1:8080}
exec mise -C "$root" run "$1" -- "${@:2}"
