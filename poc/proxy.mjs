// POC proxy between Claude Code and the API.  node poc/proxy.mjs [port]; then ANTHROPIC_BASE_URL=http://127.0.0.1:<port>
// Env: UPSTREAM, CTXKEEP_TTL=5m|1h, CTXKEEP_KEEPALIVE=1, CTXKEEP_DROP=0 (cache changes only), CTXKEEP_ARCHIVE=<dir>, CTXKEEP_LOG=<file>.
// Credentials pass through untouched. The log holds token counts only, never headers or text. Listens on localhost only.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { rewrite } from './rewrite.mjs';

const env = process.env, upstream = env.UPSTREAM ?? 'https://api.anthropic.com', dir = env.CTXKEEP_ARCHIVE, ttl = env.CTXKEEP_TTL, PING = Number(env.CTXKEEP_PING_MS ?? 270_000);
const log = (e) => { if (env.CTXKEEP_LOG) fs.appendFileSync(env.CTXKEEP_LOG, JSON.stringify(e) + '\n'); };
function archive(name, text) {
  if (!dir) return undefined;
  const file = path.join(dir, `${name}.txt`);
  if (!fs.existsSync(file)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${file}.tmp`, text, { mode: 0o600 }); fs.renameSync(`${file}.tmp`, file); }
  return file;
}
const SKIP = /^(host|connection|content-length|transfer-encoding|accept-encoding|expect|keep-alive)$/i;
const headersOf = (h) => Object.fromEntries(Object.entries(h).filter(([k]) => !SKIP.test(k)));

const pings = new Map();
/** Re-reads the cached prefix with a one-token request. The outputs behind the marker are left out, so nothing new is paid for. */
function keepAlive(url, headers, body) {
  const id = JSON.stringify(body.messages[0]).slice(0, 4000);
  clearInterval(pings.get(id)?.timer);
  // New outputs sit after the last reply, sometimes with a system message behind them.
  const from = body.messages.findLastIndex((m) => m.role === 'assistant');
  const messages = body.messages.map((m, i) => (i > from && Array.isArray(m.content) ? { ...m, content: m.content.map((b) => (b.type === 'tool_result' && !b.cache_control && JSON.stringify(b.content ?? '').includes('[ctxkeep T') ? { ...b, content: '.' } : b)) } : m));
  let n = 0;
  const timer = setInterval(async () => {
    if (++n > 13) return clearInterval(timer);
    try { const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...body, messages, max_tokens: 1, stream: false }) }); const j = await r.json(); log({ ping: n, status: r.status, usage: j.usage }); if (!r.ok) clearInterval(timer); } catch { clearInterval(timer); }
  }, PING);
  timer.unref(); pings.set(id, { timer });
}

http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  let raw = Buffer.concat(chunks), stats, sent;
  const url = upstream + req.url, headers = headersOf(req.headers);
  if (req.method === 'POST' && /^\/v1\/messages(\?|$)/.test(req.url)) {
    // Any problem here leaves the request as it came.
    try { const r = rewrite(JSON.parse(raw), { archive, ttl, min: env.CTXKEEP_DROP === '0' ? Infinity : undefined }); if (r.body.tools?.length) { sent = r.body; stats = r.stats; raw = Buffer.from(JSON.stringify(sent)); } } catch (e) { log({ error: e.name }); }
  }
  try {
    const up = await fetch(url, { method: req.method, headers, body: raw.length ? raw : undefined });
    const h = Object.fromEntries([...up.headers].filter(([k]) => !/^(content-encoding|content-length|transfer-encoding|connection)$/i.test(k)));
    res.writeHead(up.status, h);
    let head = '', tail = '';
    if (up.body) for await (const c of up.body) { res.write(c); const s = Buffer.from(c).toString(); if (head.length < 8000) head += s; tail = (tail + s).slice(-4000); }
    res.end();
    if (sent) {
      const num = (s, k) => Number([...s.matchAll(new RegExp(`"${k}":\\s*(\\d+)`, 'g'))].at(-1)?.[1] ?? 0);
      log({ status: up.status, ...(head.includes('bound to a different conversation') ? { thinkingRejected: true } : {}), ...stats, input: num(head, 'input_tokens'), write: num(head, 'cache_creation_input_tokens'), read: num(head, 'cache_read_input_tokens'), output: num(tail, 'output_tokens') });
      if (env.CTXKEEP_KEEPALIVE && up.ok) keepAlive(url, headers, sent);
    }
  } catch (e) { log({ error: e.name }); if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' }); res.end('{"type":"error","error":{"type":"api_error","message":"ctxkeep proxy could not reach the API"}}'); }
}).listen(Number(process.argv[2] ?? 8787), '127.0.0.1');
