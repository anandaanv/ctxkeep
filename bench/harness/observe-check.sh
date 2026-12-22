#!/usr/bin/env bash
# usage: observe-check.sh <workdir>. Runs real `claude` with no hook, then with ctxkeep installed twice
# (user and repository), and checks that the model was sent the same tool results.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); w=$(realpath -m "$1"); tool=$(realpath "$here/../../dist/ctxkeep.mjs")
HOOK_CMD=true "$here/run-claude.sh" "$w/run" "$here/shapes.json"; mv "$w/run" "$w/none"
# Same path for both runs, since tool results contain it.
sed 's#^echo "{\\"mcpServers#node '"$tool"' init --user; node '"$tool"' init --dir "$out/proj"; &#; s#^env -i HOME#export HOME="$out/home"; &#; s#^here=.*; out=#here='"$here"'; out=#' "$here/run-claude.sh" \
  | sed 's#^echo "{\\"hooks.*#export HOME="$out/home"#' > "$w/both.sh"
bash "$w/both.sh" "$w/run" "$here/shapes.json"; mv "$w/run" "$w/both"
node -e '
const fs=require("fs"),get=d=>{const m={};for(const l of fs.readFileSync(d+"/requests.jsonl","utf8").trim().split("\n"))for(const x of JSON.parse(l).messages)if(Array.isArray(x.content))for(const c of x.content)if(c.type=="tool_result")m[c.tool_use_id]=JSON.stringify(c.content).replace(/[0-9a-f]{8}-[0-9a-f-]{27}|tool-results\/[\w-]+/g,"ID");return m};
const a=get(process.argv[1]+"/none"),b=get(process.argv[1]+"/both"),k=Object.keys(a);
const bad=k.filter(i=>a[i]!==b[i]);console.log(k.length+" tool results compared, "+bad.length+" differ");for(const i of bad)console.log(i,a[i].slice(0,300),"\n   ",b[i]?.slice(0,300));process.exitCode=bad.length||!k.length?1:0' "$w"
