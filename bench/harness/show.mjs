// Prints, per tool result, what the hook saw and what the model was sent.
import fs from 'node:fs';
const d = process.argv[2], rd = (f) => fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const cut = (x, n = 420) => { const s = typeof x === 'string' ? x : JSON.stringify(x) ?? 'undefined'; return s.length > n ? `${s.slice(0, n)}…[${s.length} chars]` : s; };
const hooks = rd(`${d}/payloads.jsonl`), sent = new Map();
for (const r of rd(`${d}/requests.jsonl`)) for (const m of r.messages) if (Array.isArray(m.content)) for (const c of m.content) if (c.type === 'tool_result') sent.set(c.tool_use_id, c);
for (const h of hooks) {
  if (!h.tool_use_id) { console.log(`\n## ${h.hook_event_name} keys=${Object.keys(h)}`); continue; }
  console.log(`\n## ${h.hook_event_name} ${h.tool_name} ${cut(h.tool_input, 160)}\n keys: ${Object.keys(h)}\n hook: ${cut(h.tool_response ?? h.error)}\n sent: ${cut(sent.get(h.tool_use_id))}`);
}
const seen = new Set(hooks.map((h) => h.tool_use_id));
for (const [id, c] of sent) if (!seen.has(id)) console.log(`\n## NO HOOK for ${id}\n sent: ${cut(c)}`);
