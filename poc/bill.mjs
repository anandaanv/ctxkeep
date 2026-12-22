// Adds up a usage log from the fake API at Opus 5.6 list prices.
import fs from 'node:fs';
for (const f of process.argv.slice(2)) {
  const r = fs.readFileSync(f, 'utf8').trim().split('\n').map(JSON.parse), s = (k) => r.reduce((a, x) => a + x[k], 0);
  const w = r.reduce((a, x) => a + x.cache_creation_input_tokens * (x.ttl === '1h' ? 8 : 5), 0), all = s('input_tokens') + s('cache_creation_input_tokens') + s('cache_read_input_tokens');
  console.log(f.split('/').at(-2).padEnd(12), `calls ${r.length} (${r.filter((x) => x.ping).length} pings)`, `uncached ${s('input_tokens')} write ${s('cache_creation_input_tokens')} read ${s('cache_read_input_tokens')} out ${s('output_tokens')}`, `hit ${(100 * s('cache_read_input_tokens') / all).toFixed(1)}%`, `$${((s('input_tokens') * 4 + w + s('cache_read_input_tokens') * 0.2 + s('output_tokens') * 20) / 1e6).toFixed(4)}`);
}
