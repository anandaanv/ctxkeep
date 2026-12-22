// What would different cache strategies have cost on real sessions? Applies the prompt-cache rules to recorded token counts and times.
// Usage: node poc/cache-sim.mjs [sessions.json]
import fs from 'node:fs';

const PRICE = { input: 4, w5m: 5, w1h: 8, read: 0.2, output: 20 }; // USD per million tokens, Opus 5.6
const CHARS_PER_TOKEN = 2.1; // measured, see docs/savings-report.md
const CITE = 30; // tokens the model writes to cite the lines it wants kept
const STUB = 40; // tokens left in place of a dropped output

/** Turns one recorded session into the segments that each call added. A compaction or an unexplained cache loss starts a new context. */
export function segments(calls) {
  const out = []; let prev = null;
  for (const c of calls) {
    if (c.compact) { prev = null; continue; }
    const size = c.write + c.read + c.input, grown = prev ? size - prev.size : -1;
    if (!prev || grown < 0) out.push({ t: c.t, reset: true, warm: c.read, add: [{ kind: 'text', n: c.read }, { kind: 'text', n: c.write + c.input }], output: c.output });
    else {
      const res = prev.fresh.map(([chars, src]) => ({ kind: src, n: Math.ceil(chars / CHARS_PER_TOKEN) })), sum = res.reduce((a, r) => a + r.n, 0);
      const scale = sum > grown ? grown / sum : 1;
      for (const r of res) r.n = Math.floor(r.n * scale);
      out.push({ t: c.t, add: [{ kind: 'text', n: grown - res.reduce((a, r) => a + r.n, 0) }, ...res], output: c.output });
    }
    prev = { size, fresh: c.fresh };
  }
  return out;
}

/** s: { ttl, drop: 'never' | 'once' | 'batch', looks, keep, only, min, age, batch, ping } */
export function simulate(steps, s) {
  const life = s.ttl === '5m' ? 300 : 3600, wp = s.ttl === '5m' ? PRICE.w5m : PRICE.w1h;
  let ctx = [], cache = new Map(), id = 0, usd = 0; const use = { input: 0, write: 0, read: 0, output: 0, dropped: 0, calls: 0, pings: 0 }; let last = null;
  const droppable = (g) => g.kind !== 'text' && !g.gone && g.n > (s.min ?? 500) && (!s.only || g.kind === s.only);
  const shrink = (g) => { use.dropped++; use.output += CITE; return { ...g, id: ++id, n: Math.round(g.n * s.keep) + STUB, gone: true }; };
  steps.forEach((st, k) => {
    if (st.reset) ctx = [];
    // A call sees each new output in full. What it leaves behind is decided before the next call.
    if (s.drop === 'once') ctx = ctx.map((g) => (droppable(g) && k - g.k >= (s.looks ?? 1) ? shrink(g) : g));
    if (s.drop === 'batch') {
      const old = ctx.filter((g) => droppable(g) && k - g.k >= s.age);
      if (old.reduce((a, g) => a + g.n * (1 - s.keep), 0) >= s.batch) ctx = ctx.map((g) => (old.includes(g) ? shrink(g) : g));
    }
    for (const a of st.add) if (a.n > 0) ctx.push({ ...a, id: ++id, k });
    // The cache marker goes at the end, or with 'once' in front of the outputs that are about to be dropped.
    let mark = ctx.length;
    if (s.drop === 'once') { const i = ctx.findIndex((g) => droppable(g)); if (i >= 0) mark = i; }
    const keys = []; let key = ''; for (const g of ctx) keys.push((key += `${g.id},`));
    // A tiny request every 4.5 minutes, for up to an hour, reads the cached prefix and so keeps it alive.
    if (s.ping && last && !st.reset) {
      const n = Math.min(13, Math.floor((st.t - last.t) / 270));
      for (let j = 1; j <= n; j++) { use.read += last.n; use.pings++; for (const c of cache.keys()) if (cache.get(c) >= last.t + j * 270 - 1) cache.set(c, last.t + j * 270 + life); }
    }
    if (st.reset && st.warm) cache.set(keys[0], st.t + life);
    let hit = 0; for (let i = 0; i < ctx.length; i++) if ((cache.get(keys[i]) ?? -1) >= st.t) hit = i + 1;
    const tok = (a, b) => ctx.slice(a, b).reduce((x, g) => x + g.n, 0);
    const r = tok(0, hit), w = tok(hit, Math.max(hit, mark)), i = tok(Math.max(hit, mark), ctx.length);
    for (let j = 0; j < Math.max(hit, mark); j++) cache.set(keys[j], st.t + life);
    last = { t: st.t, n: r + w };
    use.read += r; use.write += w; use.input += i; use.output += st.output; use.calls++;
  });
  usd = (use.input * PRICE.input + use.write * wp + use.read * PRICE.read + use.output * PRICE.output) / 1e6;
  return { usd, ...use };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const data = JSON.parse(fs.readFileSync(process.argv[2] ?? new URL('sessions.json', import.meta.url), 'utf8'));
  const groups = { 'Click runs (3)': ['A1', 'A2', 'A3'], 'Long session': ['long'] };
  const S = [
    ['today: 1h cache, keep everything', { ttl: '1h', drop: 'never' }],
    ['5m cache, keep everything', { ttl: '5m', drop: 'never' }],
    ['5m cache with pings, keep everything', { ttl: '5m', drop: 'never', ping: true }],
    ['5m with pings, drop after one look, keep 10%', { ttl: '5m', drop: 'once', keep: 0.1, ping: true }],
    ['5m with pings, drop after one look, keep 30%', { ttl: '5m', drop: 'once', keep: 0.3, ping: true }],
    ['1h, drop after two looks, keep 10%', { ttl: '1h', drop: 'once', looks: 2, keep: 0.1 }],
    ...['1h', '5m'].flatMap((ttl) => [
      ...[0.1, 0.3].map((keep) => [`${ttl}, drop after one look, keep ${keep * 100}%`, { ttl, drop: 'once', keep }]),
      [`${ttl}, same but only non-source, keep 10%`, { ttl, drop: 'once', keep: 0.1, only: 'other' }],
      ...[[4, 5000], [8, 20000], [8, 40000]].map(([age, batch]) => [`${ttl}, drop after ${age} calls in ${batch / 1000}k batches, keep 10%`, { ttl, drop: 'batch', keep: 0.1, age, batch }]),
    ]),
  ];
  for (const [g, names] of Object.entries(groups)) {
    const steps = names.map((n) => segments(data[n]));
    const real = names.flatMap((n) => data[n]).filter((c) => !c.compact).reduce((a, c) => a + (c.write * PRICE.w1h + c.read * PRICE.read + c.input * PRICE.input + c.output * PRICE.output) / 1e6, 0);
    const base = steps.reduce((a, x) => a + simulate(x, S[0][1]).usd, 0);
    console.log(`\n${g}: real $${real.toFixed(3)}, simulator $${base.toFixed(3)} (${(100 * (base / real - 1)).toFixed(1)}%)`);
    for (const [name, s] of S) {
      const r = steps.map((x) => simulate(x, s)), sum = (k) => r.reduce((a, x) => a + x[k], 0), ctx = sum('read') + sum('write') + sum('input');
      const extra = (base - sum('usd')) / (sum('usd') / sum('calls'));
      console.log(`  ${name.padEnd(58)} $${sum('usd').toFixed(3)}  ${(100 * (sum('usd') / base - 1)).toFixed(1).padStart(6)}%  hit rate ${(100 * sum('read') / ctx).toFixed(1)}%  dropped ${String(sum('dropped')).padStart(3)}  room for ${extra.toFixed(1)} extra calls`);
    }
  }
}
