#!/usr/bin/env bash
# usage: run-claude.sh <outdir> <script.json> [replace-mode]
# Runs the installed `claude` in a throwaway HOME and project against the mock API.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); out=$(realpath -m "$1"); script=$(realpath "$2"); mode=${3:-}
rm -rf "$out"; mkdir -p "$out/home/.claude" "$out/proj"; cd "$out/proj"; git init -q .
seq 1 30 | sed 's/^/file line /' > small.txt
port=$((20000 + RANDOM % 20000))
node "$here/mock-anthropic.mjs" $port "$script" "$out/requests.jsonl" & pid=$!
trap 'kill $pid' EXIT; sleep 0.5
hook="[{\"hooks\":[{\"type\":\"command\",\"command\":\"${HOOK_CMD:-node $here/probe-hook.mjs}\"}]}]"
echo "{\"hooks\":{\"PostToolUse\":$hook,\"PostToolUseFailure\":$hook,\"SessionStart\":$hook,\"Stop\":$hook,\"SubagentStop\":$hook}}" > "$out/home/.claude/settings.json"
echo "{\"mcpServers\":{\"fix\":{\"command\":\"node\",\"args\":[\"$here/mcp-server.mjs\"]}}}" > "$out/mcp.json"
env -i HOME="$out/home" PATH="$PATH" ANTHROPIC_BASE_URL=http://127.0.0.1:$port ANTHROPIC_API_KEY=dummy \
  PROBE_LOG="$out/payloads.jsonl" ${mode:+PROBE_REPLACE=$mode} ${EXTRA_ENV:-} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
  claude -p "${PROMPT:-go}" --model claude-opus-5-6 --mcp-config "$out/mcp.json" --allowedTools 'Bash,Read,Write,Edit,Grep,Glob,Agent,Task,mcp__fix' ${CLAUDE_ARGS:-} \
  > "$out/stdout.txt" 2> "$out/stderr.txt" < /dev/null || echo "claude exit $?"
