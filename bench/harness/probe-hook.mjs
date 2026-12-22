// Records each hook payload. With PROBE_REPLACE=1, also tries to replace the output.
import fs from 'node:fs';
const p = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.appendFileSync(process.env.PROBE_LOG, JSON.stringify(p) + '\n');
if (!process.env.PROBE_REPLACE) process.exit(0);
const M = 'REPLACED-BY-HOOK';
const r = p.tool_response;
let out;
if (process.env.PROBE_REPLACE === 'string') out = M;
else if (p.tool_name === 'Bash') out = { ...r, stdout: M };
else if (p.tool_name === 'Read') out = { ...r, file: { ...r?.file, content: M } };
else if (Array.isArray(r)) out = [{ type: 'text', text: M }];
else if (r?.content) out = { ...r, content: [{ type: 'text', text: M }] };
else out = M;
if (/^PostToolUse/.test(p.hook_event_name))
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: p.hook_event_name, updatedToolOutput: out } }));
