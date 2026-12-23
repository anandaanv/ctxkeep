// The cache-friendly rewrite. A pure function of the request, so what it did to an old output is byte-identical in every later request.
import { createHash } from 'node:crypto';

export const RULES = `Large tool outputs carry a label such as [ctxkeep T8] and numbered lines. You see each of them once: before your next message is answered, everything but the lines you cite is removed.
Start your reply to a labelled output with a citation of the lines you will still need, exactly as shown here:
<keep>T8 45-60, 112</keep>
<keep>T9 none</keep>
Cite source lines you are about to edit or refer to, and errors that are not fixed yet. Cite as little as possible and never retype the lines. An output you do not cite is kept in full, which is expensive.`;

// Thinking is tied to everything in front of it: change that, and the API rejects the request. So the one reply that saw an output in
// full loses its thinking when the output is cut. Later replies never saw the full output, so their thinking stays valid.

const textOf = (b) => (typeof b.content === 'string' ? b.content : Array.isArray(b.content) && b.content.every((c) => c.type === 'text') ? b.content.map((c) => c.text).join('\n') : null);
const NUMBERED = /^\s*(\d+)[\t→]/;
/** Lines with the numbers the model sees. The Read tool already numbers its lines, so those numbers are used. */
function lines(text) {
  const raw = text.split('\n'), own = raw.filter((l) => NUMBERED.test(l)).length > raw.length * 0.8;
  return raw.map((l, i) => (own ? { n: Number(NUMBERED.exec(l)?.[1] ?? -1), s: l } : { n: i + 1, s: `${i + 1}\t${l}` }));
}
/** Citations in one reply: label -> list of [from, to]; an empty list means none. */
export function citations(message) {
  const out = new Map(), text = typeof message.content === 'string' ? message.content : message.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  for (const [, label, spec] of text.matchAll(/<keep>\s*(T\d+)\s+([^<]*)<\/keep>/g)) {
    const spans = [...spec.matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)].map(([, a, b]) => [Number(a), Number(b ?? a)]);
    if (spans.length || /none/i.test(spec)) out.set(label, [...(out.get(label) ?? []), ...spans]);
  }
  return out;
}

const without = ({ cache_control, ...b }) => b;
/** o: { min, archive(name, text) -> path, ttl } . Returns a new body and what was done to it. */
export function rewrite(body, o = {}) {
  const min = o.min ?? 2000, stats = { fresh: 0, dropped: 0, uncited: 0, removed: 0 };
  if (!body.tools?.length || !Array.isArray(body.messages)) return { body, stats };
  let label = 0, cc, mark = null;
  const messages = body.messages.map((m) => {
    if (!Array.isArray(m.content)) return { ...m };
    return { ...m, content: m.content.map((b) => { if (b.cache_control) cc = b.cache_control; return without(b); }) };
  });
  messages.forEach((m, i) => {
    if (m.role !== 'user' || !Array.isArray(m.content)) return;
    const next = messages.slice(i + 1).find((x) => x.role === 'assistant'), cited = next && citations(next);
    let cut = false;
    m.content = m.content.map((b) => {
      const text = b.type === 'tool_result' && !b.is_error ? textOf(b) : null;
      if (text === null || text.length < min) return b;
      const name = `T${++label}`, all = lines(text), numbered = all.map((l) => l.s).join('\n'), full = `[ctxkeep ${name}] ${all.length} lines\n${numbered}\n[ctxkeep ${name}] Cite what you still need: <keep>${name} ...</keep> or <keep>${name} none</keep>`;
      if (!next) { stats.fresh++; mark ??= i; return { ...b, content: full }; }
      const spans = cited.get(name);
      if (!spans) { stats.uncited++; return { ...b, content: full }; }
      const kept = all.filter((l) => spans.some(([a, z]) => l.n >= a && l.n <= z)), file = o.archive?.(createHash('sha256').update(text).digest('hex').slice(0, 12), text);
      const content = `[ctxkeep ${name}] ${kept.length} of ${all.length} lines kept as you cited them.${file ? ` Full output: ${file}` : ''}\n${kept.map((l) => l.s).join('\n')}`;
      if (content.length >= full.length) return { ...b, content: full };
      cut = true; stats.dropped++; stats.removed += full.length - content.length;
      return { ...b, content };
    });
    for (let j = i + 1; cut && j < messages.length && !(messages[j].role === 'user'); j++) {
      const a = messages[j]; if (a.role === 'assistant' && Array.isArray(a.content)) a.content = a.content.filter((b) => !/thinking/.test(b.type));
    }
  });
  // One marker in front of the outputs that will be dropped, or at the end when there are none; one more at the previous reply, so a long step still finds the last prefix.
  const system = typeof body.system === 'string' ? [{ type: 'text', text: body.system }] : (body.system ?? []);
  const out = { ...body, system: min === Infinity ? system : [...system, { type: 'text', text: RULES }], messages };
  if (cc) {
    const at = (i) => { const c = messages[i]?.content; if (Array.isArray(c)) for (let j = c.length - 1; j >= 0; j--) if (!/thinking/.test(c[j].type)) { c[j] = { ...c[j], cache_control: cc }; return true; } return false; };
    const used = [...(body.tools ?? []), ...system].filter((b) => b.cache_control).length, end = mark === null ? messages.length - 1 : mark - 1;
    at(end);
    if (used < 3) { const prev = messages.findLastIndex((m, i) => i < end && m.role === 'assistant'); if (prev >= 0) at(prev); }
  }
  if (o.ttl) for (const b of [...(out.tools ?? []), ...out.system, ...messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []))]) if (b.cache_control) b.cache_control = { type: 'ephemeral', ttl: o.ttl };
  return { body: out, stats };
}
