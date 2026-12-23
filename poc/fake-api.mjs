// Stand-in for the Messages API that bills like the real prompt cache: a prefix hash per block, markers, a 20-block look-back and expiry.
// node poc/fake-api.mjs <port> <script.json> <usage.jsonl>. It cites the first 10% of each labelled output, as a model would.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
const [port, script, out] = process.argv.slice(2), steps = JSON.parse(fs.readFileSync(script, 'utf8')), cache = new Map(), SCALE = Number(process.env.LIFE_SCALE ?? 1);
const tok = (s) => Math.ceil(s.length / 2.1); let n = 0;
const clean = (b) => { const { cache_control, ...r } = b; return JSON.stringify(r); };
export function bill(body, now) {
  const list = (c) => (typeof c === 'string' ? [{ type: 'text', text: c }] : (c ?? []));
  const blocks = [...(body.tools ?? []), ...list(body.system), ...body.messages.flatMap((m) => list(m.content).map((b) => ({ ...b, _r: m.role })))];
  let h = ''; const keys = blocks.map((b) => (h = createHash('sha256').update(h + clean(b)).digest('hex'))), size = blocks.map((b) => tok(clean(b))), sum = (a, z) => size.slice(a, z).reduce((x, y) => x + y, 0);
  const marks = blocks.flatMap((b, i) => (b.cache_control ? [i] : [])); let hit = 0;
  if (marks.length > 4) throw new Error('more than 4 cache markers');
  for (const m of marks) for (let i = m; i >= 0 && i > m - 20; i--) if ((cache.get(keys[i]) ?? -1) >= now) { hit = Math.max(hit, i + 1); break; }
  const end = Math.max(hit, (marks.at(-1) ?? -1) + 1);
  for (const m of marks) cache.set(keys[m], now + (blocks[m].cache_control.ttl === '1h' ? 3600e3 : 300e3) * SCALE);
  if (hit) for (const m of marks) if (m < hit) cache.set(keys[m], now + (blocks[m].cache_control.ttl === '1h' ? 3600e3 : 300e3) * SCALE);
  return { read: sum(0, hit), write: sum(hit, end), input: sum(end, blocks.length), ttl: blocks[marks.at(-1)]?.cache_control.ttl ?? '5m' };
}
http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}'); return; }
  const body = JSON.parse(b), main = body.tools?.length > 0, ping = body.max_tokens === 1; let u;
  try { u = bill(body, Date.now()); } catch (e) { res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: e.message } })); return; }
  const step = main && !ping ? steps[n++] : undefined, uses = step ? (step.parallel ?? [step]).filter((x) => x.name) : [];
  const last = JSON.stringify(body.messages.slice(body.messages.findLastIndex((m) => m.role === 'assistant') + 1)), seen = main && !ping ? [...last.matchAll(/\[ctxkeep (T\d+)\] (\d+) lines/g)] : [];
  const cites = seen.map(([, t, l]) => `<keep>${t} 1-${Math.max(1, Math.round(l / 10))}</keep>`).join('\n');
  const content = [...(cites ? [{ type: 'text', text: cites }] : []), ...uses.map((x, i) => ({ type: 'tool_use', id: `toolu_fake_${n}_${i}`, name: x.name, input: x.input }))];
  if (!uses.length) content.push({ type: 'text', text: 'done' });
  const usage = { input_tokens: u.input, cache_creation_input_tokens: u.write, cache_read_input_tokens: u.read, output_tokens: content.reduce((a, c) => a + tok(JSON.stringify(c.text ?? c.input)), 0) };
  if (main) fs.appendFileSync(out, JSON.stringify({ ping, ttl: u.ttl, ...usage, wait: step?.wait }) + '\n');
  if (process.env.DUMP && main) fs.appendFileSync(process.env.DUMP, b + '\n');
  const msg = { id: `msg_fake_${n}_${Date.now()}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: uses.length ? 'tool_use' : 'end_turn', stop_sequence: null, usage };
  if (!body.stream) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(msg)); return; }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const ev = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
  ev('message_start', { message: { ...msg, content: [], stop_reason: null } });
  content.forEach((c, index) => {
    ev('content_block_start', { index, content_block: c.type === 'text' ? { type: 'text', text: '' } : { ...c, input: {} } });
    ev('content_block_delta', { index, delta: c.type === 'text' ? { type: 'text_delta', text: c.text } : { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
    ev('content_block_stop', { index });
  });
  ev('message_delta', { delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage }); ev('message_stop', {}); res.end();
}).listen(Number(port), '127.0.0.1');
