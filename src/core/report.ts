import { estTokens } from './rules.ts';
import type { Config } from './config.ts';
import { toEntry } from './store.ts';
import type { Transcript, TranscriptEvent } from './transcript.ts';
import type { Entry, LogEntry } from './types.ts';

export interface Price { input: number; write5m: number; write1h: number; read: number; output: number }
export type Prices = Record<string, Price | string>;
type Call = Extract<TranscriptEvent, { type: 'call' }>;
type Basis = 'estimated' | 'real' | 'mixed' | 'not measurable';
interface Num { value: number | null; basis: Basis; note?: string }

const LABEL_COST = estTokens('[ctxkeep T000]'.length);
const GATE = 10;

export function priceOf(prices: Prices, model: string): Price | null {
  const p = prices[model] ?? prices[model.replace(/-\d{8}$/, '')];
  return p && typeof p === 'object' ? p : null;
}

/** Runs the trim rules over a transcript, as the hook would have during the session. */
export function replay(t: Transcript, c: Config): Entry[] {
  const out: Entry[] = [], history = new Map<string, Entry[]>();
  let n = 0;
  for (const e of t.events) {
    const h = history.get(e.agent) ?? history.set(e.agent, []).get(e.agent)!;
    if (e.type === 'compact') { const m: Entry = { v: 1, type: 'compact', t: '', session: t.session, harness: t.harness }; h.push(m); out.push(m); }
    if (e.type === 'output') { const x = toEntry({ type: 'output', harness: t.harness, session: t.session, cwd: '', output: e.output }, c, h, () => `T${++n}`, 0, ''); h.push(x); out.push(x); }
  }
  return out;
}

export interface Totals {
  sessions: number; withTranscript: number; outputs: number; trimmed: number; unsized: number; transcriptOutputs: number; matched: number;
  original: number; gross: Record<string, number>; notices: number; labels: number; harnessShortened: number; blockedFailed: number;
  savedUsd: number; actualUsd: number; unpriced: string[]; savedPriced: boolean;
  calls: number; usage: { input: number; write5m: number; write1h: number; read: number; output: number };
  replaced: number; rerun: number; shellTrims: number; fileReadGross: number; fileReadUsd: number; readBack: number; calChars: number; calTokens: number; ms: number[];
}
export const empty = (): Totals => ({
  sessions: 0, withTranscript: 0, outputs: 0, trimmed: 0, unsized: 0, transcriptOutputs: 0, matched: 0, original: 0, gross: {}, notices: 0, labels: 0,
  harnessShortened: 0, blockedFailed: 0, savedUsd: 0, actualUsd: 0, unpriced: [], savedPriced: true, calls: 0,
  usage: { input: 0, write5m: 0, write1h: 0, read: 0, output: 0 }, replaced: 0, rerun: 0, shellTrims: 0, fileReadGross: 0, fileReadUsd: 0, readBack: 0, calChars: 0, calTokens: 0, ms: [],
});
const TRIMS = new Set(['repeat-read', 'shell', 'mcp']);

/** Adds one session to the totals. */
export function add(T: Totals, entries: Entry[], t: Transcript | null, prices: Prices, logged: boolean): void {
  T.sessions++;
  const after = new Map<string, Call[]>(), chars = new Map<string, number>();
  if (t) {
    T.withTranscript++;
    const open = new Map<string, { id: string; calls: Call[] }[]>(), prev = new Map<string, Call>(), gap = new Map<string, number>();
    for (const e of t.events) {
      const o = open.get(e.agent) ?? open.set(e.agent, []).get(e.agent)!;
      if (e.type === 'compact') { open.set(e.agent, []); prev.delete(e.agent); }
      else if (e.type === 'noise') gap.set(e.agent, NaN);
      else if (e.type === 'output') {
        T.transcriptOutputs++;
        const calls: Call[] = [];
        o.push({ id: e.output.id, calls }); after.set(e.output.id, calls); chars.set(e.output.id, e.output.text.length);
        gap.set(e.agent, (gap.get(e.agent) ?? 0) + e.output.text.length);
      } else {
        for (const x of o) x.calls.push(e);
        T.calls++;
        for (const k of ['input', 'write5m', 'write1h', 'read', 'output'] as const) T.usage[k] += e[k];
        const p = priceOf(prices, e.model);
        if (p) T.actualUsd += (e.input * p.input + e.write5m * p.write5m + e.write1h * p.write1h + e.read * p.read + e.output * p.output) / 1e6;
        else if (!T.unpriced.includes(e.model)) T.unpriced.push(e.model);
        // The prompt grows by the last reply plus the tool results: that yields real tokens per character.
        const ctx = (c: Call) => c.input + c.write5m + c.write1h + c.read, q = prev.get(e.agent), g = gap.get(e.agent) ?? 0;
        if (q && g >= 2000) { const d = ctx(e) - ctx(q) - q.output; if (d > 0) { T.calChars += g; T.calTokens += d; } }
        prev.set(e.agent, e); gap.set(e.agent, 0);
      }
    }
  }
  const outs = entries.filter((e): e is LogEntry => e.type === 'output'), pending = new Map<string, number>();
  for (const e of outs) {
    T.outputs++;
    if (logged) T.ms.push(e.ms);
    const real = chars.get(e.id), trims = TRIMS.has(e.rule);
    if (real !== undefined) T.matched++;
    // A replaced output is in the transcript at its trimmed size, so its original size comes from the log.
    const original = real !== undefined && !e.on ? estTokens(real) : e.original;
    if (real === undefined && !e.sized) T.unsized++;
    T.original += original;
    if (e.spilled) T.harnessShortened += Math.max(0, e.full - original);
    if (e.rule.startsWith('blocked-failed')) T.blockedFailed += original;
    if (e.readsArchive) T.readBack++;
    if (e.on) T.replaced++;
    if (e.key) {
      const k = `${e.agent}:${e.key}`, waiting = pending.get(k) ?? 0;
      if (e.kind === 'shell' && waiting) { T.rerun++; pending.set(k, waiting - 1); }
      if (trims && e.kind === 'shell') pending.set(k, (pending.get(k) ?? 0) + 1);
    }
    let net = 0;
    if (trims) {
      const g = original - (e.sent - e.notice);
      T.trimmed++; T.gross[e.rule] = (T.gross[e.rule] ?? 0) + g; T.notices += e.notice; net = g - e.notice;
      if (e.kind === 'shell') T.shellTrims++;
      if (e.printsFiles) T.fileReadGross += g;
    } else if (e.label) { T.labels += LABEL_COST; net = -LABEL_COST; }
    // First call after the output writes it to the cache; every later call reads it again.
    after.get(e.id)?.forEach((c, i) => {
      const p = priceOf(prices, c.model);
      if (!p) { T.savedPriced = false; return; }
      const usd = (net * (i ? p.read : c.write1h > c.write5m ? p.write1h : c.write5m ? p.write5m : p.input)) / 1e6;
      T.savedUsd += usd;
      if (trims && e.printsFiles) T.fileReadUsd += usd;
    });
  }
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const r2 = (n: number, d = 4) => Number(n.toFixed(d));

export function summarise(T: Totals) {
  const gross = sum(T.gross), overhead = T.notices + T.labels, has = T.withTranscript > 0;
  const cost = has && T.savedPriced ? r2(T.savedUsd) : null, actual = has && !T.unpriced.length ? r2(T.actualUsd) : null;
  const pct = cost !== null && actual ? r2((T.savedUsd / T.actualUsd) * 100, 2) : null, cpt = T.calTokens ? r2(T.calChars / T.calTokens, 2) : null;
  const ms = [...T.ms].sort((a, b) => a - b), est = (value: number | null, note?: string): Num => ({ value, basis: 'estimated', note });
  const real = (value: number | null): Num => (has ? { value, basis: 'real' } : { value: null, basis: 'not measurable', note: 'no transcript' });
  const none = (note: string): Num => ({ value: null, basis: 'not measurable', note });
  return {
    sessions: T.sessions, sessionsWithTranscript: T.withTranscript,
    toolOutputs: T.outputs, wouldTrim: T.trimmed, reallyTrimmed: T.replaced, unsizedOutputs: T.unsized,
    hookCoverage: T.ms.length && has ? { value: T.transcriptOutputs ? r2((T.matched / T.transcriptOutputs) * 100, 1) : null, basis: 'real' as Basis } : none('needs hook log and transcript'),
    toolOutputTokens: est(T.original, 'characters / 4'),
    grossTokensRemoved: est(gross), grossByRule: Object.fromEntries(Object.entries(T.gross).map(([k, v]) => [k, est(v)])),
    overheadTokens: est(overhead, `notices ${T.notices}, labels ${T.labels}; keep blocks, restored lines and re-fetches do not exist in observe mode`),
    netTokensSaved: est(gross - overhead),
    netCostSavedUsd: est(cost, 'estimated tokens x real later calls x list price'),
    netCostSavedPercent: est(pct, 'of actual cost below; assumes trimming causes no extra calls'),
    netCostSavedPercentCalibrated: est(pct !== null && cpt ? r2((pct * 4) / cpt, 2) : null, 'same, using measured characters per token instead of 4'),
    fileReadsThroughShell: { grossTokens: est(T.fileReadGross, 'part of the shell rule: cat, sed -n, head or tail of a file, which the model may need in full'),
      netCostSavedPercentWithout: est(pct === null ? null : r2(((T.savedUsd - T.fileReadUsd) / T.actualUsd) * 100, 2), 'net cost saved if those pass untouched') },
    gate: pct === null ? 'unknown' : pct >= GATE ? `pass (>= ${GATE}%)` : `below ${GATE}%`,
    actualUsage: { apiCalls: real(T.calls), input: real(T.usage.input), cacheWrite5m: real(T.usage.write5m), cacheWrite1h: real(T.usage.write1h), cacheRead: real(T.usage.read), output: real(T.usage.output) },
    actualCostUsd: { ...real(actual), note: T.unpriced.length ? `no price for ${T.unpriced.join(', ')}` : 'real tokens x list price' },
    charsPerToken: { ...real(cpt), note: 'tool-result characters / real prompt growth' },
    refetchRate: T.replaced ? est(r2(((T.readBack + T.rerun) / T.replaced) * 100, 1), 'reads of saved outputs plus exact reruns, per trimmed output, %') : none('nothing is hidden in observe mode'),
    rerunRateProxy: est(T.shellTrims ? r2((T.rerun / T.shellTrims) * 100, 1) : null, 'would-trim shell outputs whose exact command ran again, %'),
    archiveReadBacks: { value: T.readBack, basis: 'real' as Basis, note: "reads of files where the harness itself saved long output" },
    keptLineUse: none('no kept lines before M3'),
    harnessAlreadyRemoved: est(T.harnessShortened, 'tokens the harness moved to disk by itself; not counted as savings'),
    failedOutputTokensLocked: est(T.blockedFailed, 'over the limit, but the harness does not let a hook replace a failed call'),
    hookMs: ms.length ? { median: { value: ms[ms.length >> 1]!, basis: 'real' as Basis }, max: { value: ms.at(-1)!, basis: 'real' as Basis } } : null,
  };
}

export function format(s: ReturnType<typeof summarise>): string {
  const n = (x: { value: number | null; basis: string; note?: string }, pre = '', post = '') =>
    `${x.value === null ? 'n/a' : pre + x.value.toLocaleString('en-US', { maximumFractionDigits: 4 }) + post}  [${x.basis}]${x.note ? `  ${x.note}` : ''}`;
  const rows: [string, string][] = [
    ['Sessions', `${s.sessions} (${s.sessionsWithTranscript} with a transcript)`],
    ['Tool outputs', `${s.toolOutputs}, of which ${s.wouldTrim} would be trimmed and ${s.reallyTrimmed} were${s.unsizedOutputs ? `, ${s.unsizedOutputs} of unknown size` : ''}`],
    ['Hook coverage', n(s.hookCoverage, '', '%')], ['Tool output tokens', n(s.toolOutputTokens)],
    ['Gross tokens removed', n(s.grossTokensRemoved)], ...Object.entries(s.grossByRule).map(([k, v]): [string, string] => [`  by ${k}`, n(v)]),
    ['  of it, files via shell', n(s.fileReadsThroughShell.grossTokens)], ['Overhead', n(s.overheadTokens)], ['Net tokens saved', n(s.netTokensSaved)], ['Net cost saved', n(s.netCostSavedUsd, '$')],
    ['  share of actual cost', n(s.netCostSavedPercent, '', '%')], ['  same, calibrated', n(s.netCostSavedPercentCalibrated, '', '%')], ['  without those files', n(s.fileReadsThroughShell.netCostSavedPercentWithout, '', '%')], ['  M0 gate', s.gate],
    ['Actual API calls', n(s.actualUsage.apiCalls)], ['  input', n(s.actualUsage.input)], ['  cache write, 5 min', n(s.actualUsage.cacheWrite5m)],
    ['  cache write, 1 hour', n(s.actualUsage.cacheWrite1h)], ['  cache read', n(s.actualUsage.cacheRead)], ['  output', n(s.actualUsage.output)], ['Actual cost', n(s.actualCostUsd, '$')],
    ['Characters per token', n(s.charsPerToken)], ['Re-fetch rate', n(s.refetchRate)], ['  rerun proxy', n(s.rerunRateProxy, '', '%')], ['  read-backs', n(s.archiveReadBacks)],
    ['Kept-line use', n(s.keptLineUse)], ['Harness already removed', n(s.harnessAlreadyRemoved)], ['Failed output, locked', n(s.failedOutputTokensLocked)],
    ...(s.hookMs ? [['Hook time, median', n(s.hookMs.median, '', ' ms')], ['Hook time, max', n(s.hookMs.max, '', ' ms')]] as [string, string][] : []),
  ];
  const w = Math.max(...rows.map(([k]) => k.length));
  return rows.map(([k, v]) => `${k.padEnd(w)}  ${v}`).join('\n');
}
