#!/usr/bin/env bash
# usage: COPILOT=<path to copilot> run-copilot.sh <outdir> <script.json> [replace]
# Runs the real Copilot CLI (bring-your-own-model mode) against the mock API.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); out=$(realpath -m "$1"); script=$(realpath "$2"); mode=${3:-}
rm -rf "$out"; mkdir -p "$out/home" "$out/proj/.github/hooks"; cd "$out/proj"; git init -q .
seq 1 30 | sed 's/^/file line /' > small.txt; seq 1 4000 > big.txt
port=$((20000 + RANDOM % 20000))
node "$here/mock-anthropic.mjs" $port "$script" "$out/requests.jsonl" & pid=$!
trap 'kill $pid' EXIT; sleep 0.5
h() { echo "\"$1\":[{\"type\":\"command\",\"bash\":\"node $here/probe-copilot.mjs $1\",\"timeoutSec\":10}]"; }
echo "{\"version\":1,\"hooks\":{$(h sessionStart),$(h postToolUse),$(h postToolUseFailure),$(h agentStop),$(h sessionEnd),$(h preCompact)}}" > .github/hooks/probe.json
env -i HOME="$out/home" PATH="$PATH" COPILOT_PROVIDER_TYPE=anthropic COPILOT_PROVIDER_BASE_URL=http://127.0.0.1:$port \
  COPILOT_PROVIDER_API_KEY=dummy COPILOT_MODEL=claude-sonnet-4 COPILOT_OFFLINE=true COPILOT_ALLOW_ALL=true PROBE_LOG="$out/payloads.jsonl" ${mode:+PROBE_REPLACE=1} \
  timeout 90 "$COPILOT" -p go --allow-all --additional-mcp-config "{\"mcpServers\":{\"fix\":{\"type\":\"local\",\"command\":\"node\",\"args\":[\"$here/mcp-server.mjs\"],\"tools\":[\"*\"]}}}" \
  > "$out/stdout.txt" 2>&1 < /dev/null || echo "copilot exit $?"
