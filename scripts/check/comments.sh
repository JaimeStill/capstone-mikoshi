#!/usr/bin/env bash
# The check's comments step: every comment line in the tracked TS, JS, CSS, shell, and TOML files
# fits in 100 columns, counted in characters, #MISE lines aside, exiting 1 naming each that doesn't.
# See architecture/principles/comments.md
set -euo pipefail
cd "$(dirname "$0")/../.."

slash=()
hash=()
while IFS= read -r -d '' file; do
  [[ -f $file ]] || continue
  case $file in
    *.ts | *.mts | *.cts | *.tsx | *.js | *.mjs | *.cjs | *.jsx | *.css) slash+=("$file") ;;
    *.sh | *.bash | *.toml) hash+=("$file") ;;
    */*.* | *.*) ;;
    *) if head -n 1 "$file" | grep -Eq '^#!.*[/ ](ba)?sh$'; then hash+=("$file"); fi ;;
  esac
done < <(git ls-files -z)

# shellcheck disable=SC2016 # the awk program's $0 is awk's, not the shell's.
program='
function cols(line, bytes) {
  bytes = line
  return length(line) - gsub(/[\200-\277]/, "", bytes)
}
FNR == 1 { block = 0 }
{
  comment = 0
  if (mode == "slash") {
    if (block) {
      comment = 1
      if (index($0, "*/")) block = 0
    } else if ($0 ~ /^[ \t]*\/\// || $0 ~ /[ \t]\/\/([ \t]|$)/) {
      comment = 1
    } else if (match($0, /(^|[ \t])\/\*/)) {
      comment = 1
      if (!index(substr($0, RSTART + RLENGTH), "*/")) block = 1
    }
  } else if ($0 !~ /^#MISE/ && ($0 ~ /^[ \t]*#/ || $0 ~ /[ \t]#([ \t]|$)/)) {
    comment = 1
  }
  if (comment && (n = cols($0)) > 100) {
    printf "%s:%d: comment is %d columns; rewrap it to 100\n", FILENAME, FNR, n
    failed = 1
  }
}
END { exit failed }
'

failed=0
if ((${#slash[@]})); then
  LC_ALL=C awk -v mode=slash "$program" "${slash[@]}" || failed=1
fi
if ((${#hash[@]})); then
  LC_ALL=C awk -v mode=hash "$program" "${hash[@]}" || failed=1
fi
exit "$failed"
