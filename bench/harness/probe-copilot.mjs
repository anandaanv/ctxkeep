// Records each Copilot hook payload. With PROBE_REPLACE=1, returns modifiedResult.
import fs from 'node:fs';
const p = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.appendFileSync(process.env.PROBE_LOG, JSON.stringify({ _event: process.argv[2], ...p }) + '\n');
if (process.env.PROBE_REPLACE && /^postToolUse/.test(process.argv[2] ?? ''))
  console.log(JSON.stringify({ modifiedResult: { resultType: 'success', textResultForLlm: 'REPLACED-BY-HOOK' } }));
