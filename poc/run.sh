#!/usr/bin/env bash
# Runs the real `claude` against the fake API, directly or through the proxy. usage: run.sh <outdir> <direct|proxy> [ENV=value for the proxy ...]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); out=$(realpath -m "$1"); mode=$2; shift 2
rm -rf "$out"; mkdir -p "$out/home" "$out/proj"; cd "$out/proj"; git init -q .
for f in a b c; do seq 1 400 | sed "s/.*/item & = & # some source text in $f/" > $f.py; done
p=$((20000 + RANDOM % 10000)); q=$((p + 10001))
DUMP="$out/requests.jsonl" LIFE_SCALE="${LIFE_SCALE:-1}" node "$here/fake-api.mjs" $p "${STEPS:-$here/steps.json}" "$out/usage.jsonl" & a=$!
env UPSTREAM=http://127.0.0.1:$p CTXKEEP_ARCHIVE="$out/archive" CTXKEEP_LOG="$out/proxy.jsonl" "$@" node "$here/proxy.mjs" $q & b=$!
trap 'kill $a $b' EXIT; sleep 0.6; port=$p; [ "$mode" = proxy ] && port=$q
env -i HOME="$out/home" PATH="$PATH" ANTHROPIC_BASE_URL=http://127.0.0.1:$port ANTHROPIC_API_KEY=dummy CLAUDE_CODE_PROMPT_CACHE_TTL="${TTL:-1h}" CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
  claude -p go --model claude-opus-5-6 --allowedTools 'Bash,Read,Edit' > "$out/stdout.txt" 2> "$out/stderr.txt" < /dev/null || echo "claude exit $?"
