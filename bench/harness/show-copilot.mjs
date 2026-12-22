// Prints Copilot hook payloads beside what the model was sent. Payloads carry no tool-call id, so pair by order.
import fs from 'node:fs';
const d = process.argv[2], n = Number(process.argv[3] ?? 300), rd = (f) => fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const cut = (x) => { const s = typeof x === 'string' ? x : JSON.stringify(x) ?? 'undefined'; return s.length > n ? `${s.slice(0, n)}…[${s.length} chars]` : s; };
const sent = new Map();
for (const r of rd(`${d}/requests.jsonl`)) for (const m of r.messages) if (Array.isArray(m.content)) for (const c of m.content) if (c.type === 'tool_result') sent.set(c.tool_use_id, c.content);
const s = [...sent.values()];
let i = 0;
for (const h of rd(`${d}/payloads.jsonl`)) {
  console.log(`\n## ${h._event} ${h.toolName ?? ''} ${cut(h.toolArgs ?? '')}\n keys: ${Object.keys(h)}`);
  if (/^postToolUse/.test(h._event)) console.log(` hook: ${cut(h.toolResult ?? h.error)}\n sent: ${cut(s[i++])}`); else console.log(` ${cut(h)}`);
}
console.log(`\npayloads with tool results: ${i}, results sent: ${s.length}`);
