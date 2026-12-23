// One real task against the real API, once per strategy.
// usage: node poc/live.mjs <new-outdir> <repo-dir> <commit> <prompt-file> [baseline cache drop both]
// A prompt file that ends in .json holds a list of messages, sent one after another in the same session.
// Uses your normal Claude Code login, so it counts against your plan's limits. Only with CTXKEEP_USE_API_KEY=1 does it use
// ANTHROPIC_API_KEY, which costs real money: about BUDGET dollars per run at most (default 3). Keep-alive pings are sent only then.
// Every strategy goes through the proxy, so that all are measured the same way. Deletes nothing: the output folder must not exist yet.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [outArg, repo, commit, promptFile, ...names] = process.argv.slice(2), E = process.env, here = path.dirname(fileURLToPath(import.meta.url));
const ARMS = { baseline: { ttl: '1h' }, cache: { ttl: '5m', ping: true }, drop: { ttl: '1h', drop: true }, both: { ttl: '5m', ping: true, drop: true } };
const KEY = E.CTXKEEP_USE_API_KEY === '1';
const arms = names.length ? names : KEY ? Object.keys(ARMS) : LONG ? ['baseline', 'drop'] : ['baseline', 'cache', 'both'], out = path.resolve(outArg ?? ''), text = fs.readFileSync(promptFile, 'utf8'), LONG = promptFile.endsWith('.json'), prompts = LONG ? JSON.parse(text) : [text];
if (KEY && !E.ANTHROPIC_API_KEY) throw new Error('set ANTHROPIC_API_KEY');
for (const a of arms) if (!ARMS[a]) throw new Error(`unknown strategy ${a}`);
fs.mkdirSync(out); // fails if it exists

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1e9 });
const pick = (...k) => Object.fromEntries(k.filter((x) => E[x]).map((x) => [x, E[x]]));
const NET = pick('PATH', 'HTTPS_PROXY', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS');

async function one(arm, port) {
  const a = ARMS[arm], d = path.join(out, arm), work = path.join(d, 'work'), log = path.join(d, 'proxy.jsonl');
  fs.mkdirSync(path.join(d, 'home'), { recursive: true });
  git('clone', '-q', path.resolve(repo), work); git('-C', work, 'checkout', '-q', commit); git('-C', work, 'remote', 'remove', 'origin');
  const proxy = spawn(process.execPath, [path.join(here, 'proxy.mjs'), String(port)], { stdio: 'inherit', env: { ...NET, NODE_USE_ENV_PROXY: '1', NO_PROXY: '127.0.0.1,localhost', ...pick('UPSTREAM', 'CTXKEEP_PING_MS'), CTXKEEP_LOG: log, CTXKEEP_ARCHIVE: path.join(d, 'archive'), CTXKEEP_TTL: a.ttl, CTXKEEP_DROP: a.drop ? '1' : '0', ...(a.ping && KEY ? { CTXKEEP_KEEPALIVE: '1' } : {}) } });
  await new Promise((r) => setTimeout(r, 1000));
  const t = Date.now(), cli = spawn('claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', E.MODEL ?? 'claude-opus-5-6', '--max-budget-usd', E.BUDGET ?? (LONG ? '10' : '3'), '--allowedTools', 'Bash,Read,Edit,Write,Grep,Glob', '--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'], {
    cwd: work, stdio: ['pipe', 'pipe', fs.openSync(path.join(d, 'stderr.txt'), 'w')],
    env: { ...NET, ...(KEY ? { HOME: path.join(d, 'home'), ANTHROPIC_API_KEY: E.ANTHROPIC_API_KEY } : pick('HOME', 'USER', 'CLAUDE_CONFIG_DIR', ...(E.CTXKEEP_TEST ? ['CLAUDE_CODE_OAUTH_TOKEN'] : []))), NO_PROXY: '127.0.0.1,localhost', ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, CLAUDE_CODE_PROMPT_CACHE_TTL: a.ttl, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
  });
  // The transcript stays on this machine. It is only used to count outputs that were opened again.
  const seen = new Set(); let done = 0, again = 0, fetched = 0, buf = '', stop = '';
  const send = () => (done < prompts.length && !stop ? cli.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: prompts[done] } }) + '\n') : cli.stdin.end());
  cli.stdin.on('error', () => {}); cli.stdout.setEncoding('utf8');
  cli.stdout.on('data', (c) => {
    fs.appendFileSync(path.join(d, 'transcript.jsonl'), c); buf += c;
    for (let n; (n = buf.indexOf('\n')) >= 0; buf = buf.slice(n + 1)) {
      let e; try { e = JSON.parse(buf.slice(0, n)); } catch { continue; }
      if (e.type === 'assistant') for (const b of e.message.content) if (b.type === 'tool_use') {
        if (JSON.stringify(b.input).includes(path.join(d, 'archive'))) fetched++;
        else if (b.name === 'Read') { if (seen.has(b.input.file_path)) again++; seen.add(b.input.file_path); }
      }
      if (e.type === 'result') { if (e.is_error || e.subtype !== 'success') stop = e.subtype; else { done++; console.error(`${arm}: ${done} of ${prompts.length} done, ${Math.round((Date.now() - t) / 60000)} min`); } send(); }
    }
  });
  send();
  const code = await new Promise((r) => cli.on('close', r)); proxy.kill();
  git('-C', work, 'add', '-A'); fs.writeFileSync(path.join(d, 'change.patch'), git('-C', work, 'diff', '--cached'));

  const rows = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [], ok = rows.filter((r) => r.status === 200);
  const u = ok.map((r) => (r.ping ? { input: r.usage?.input_tokens, write: r.usage?.cache_creation_input_tokens, read: r.usage?.cache_read_input_tokens, output: r.usage?.output_tokens } : r)), s = (k) => u.reduce((x, r) => x + (r[k] ?? 0), 0);
  const last = rows.filter((r) => 'dropped' in r).at(-1) ?? {}, usd = (s('input') * 4 + s('write') * (a.ttl === '1h' ? 8 : 5) + s('read') * 0.2 + s('output') * 20) / 1e6; // Opus 5.6 list prices
  // What this same run would have cost with nothing dropped, at about 2.5 characters per token.
  let W = 0, R = 0, prev = 0;
  for (const x of ok.filter((x) => !x.ping)) { const c = x.input + x.write + x.read + x.removed / 2.5; W += Math.max(0, c - prev); R += Math.min(c, prev); prev = c; }
  const keep = (W * (a.ttl === '1h' ? 8 : 5) + R * 0.2 + s('output') * 20) / 1e6;
  return `${arm.padEnd(9)} $${usd.toFixed(3)}  calls ${u.length} (${ok.filter((r) => r.ping).length} pings)  uncached ${s('input')} write ${s('write')} read ${s('read')} out ${s('output')}  hit ${((100 * s('read')) / (s('input') + s('write') + s('read') || 1)).toFixed(1)}%  dropped ${last.dropped ?? 0} uncited ${last.uncited ?? 0}  failed ${rows.length - ok.length}  thinking rejected ${rows.filter((r) => r.thinkingRejected).length}  ${Math.round((Date.now() - t) / 1000)}s  exit ${code}  steps ${done}/${prompts.length}${stop ? ` stopped: ${stop}` : ''}  same run with nothing dropped ~$${keep.toFixed(3)}  largest request ${Math.max(0, ...ok.map((x) => (x.input ?? 0) + (x.write ?? 0) + (x.read ?? 0)))}  fetched back ${fetched}  files read again ${again}`;
}
console.log((await Promise.all(arms.map((a, i) => one(a, 18080 + i)))).join('\n'));
