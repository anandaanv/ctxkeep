import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Config } from './config.ts';
import { decide, estTokens, printsFiles, sha, type Decision } from './rules.ts';
import type { Entry, HookEvent, LogEntry } from './types.ts';

const WEEK = 7 * 24 * 3600 * 1000;

export function findRoot(cwd: string): string {
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (d === path.dirname(d)) return path.resolve(cwd);
  }
}
export const storeDir = (root: string): string => process.env.CTXKEEP_DIR ?? path.join(root, '.ctxkeep');
const safe = (s: string) => s.replace(/[^\w.-]/g, '_').replace(/^\.+/, '_').slice(0, 100) || 'unknown';

/** Creates the store with a .gitignore that hides it; rewrites one that a full disk left empty. */
function ensureStore(store: string): void {
  const f = path.join(store, '.gitignore');
  if (fs.statSync(f, { throwIfNoEntry: false })?.size) return;
  fs.mkdirSync(store, { recursive: true, mode: 0o700 });
  fs.writeFileSync(f, '*\n');
}
function ensure(store: string, session: string): string {
  ensureStore(store);
  const dir = path.join(store, 's', safe(session));
  fs.mkdirSync(path.join(dir, 'claims'), { recursive: true, mode: 0o700 });
  return dir;
}

/** Atomically creates a file; false if another process got there first. */
function claim(file: string): boolean {
  try { fs.closeSync(fs.openSync(file, 'wx', 0o600)); return true; } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
}
function nextLabel(dir: string): string {
  const claims = path.join(dir, 'claims');
  for (let n = fs.readdirSync(claims).filter((f) => /^T\d+$/.test(f)).length + 1; ; n++) if (claim(path.join(claims, `T${n}`))) return `T${n}`;
}
export function readLog(dir: string): Entry[] {
  let raw = '';
  try { raw = fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8'); } catch { return []; }
  return raw.split('\n').flatMap((l) => { try { return l ? [JSON.parse(l) as Entry] : []; } catch { return []; } });
}
/** Starts with a newline too, so a line cut short by a full disk cannot swallow this one. Readers skip blank lines. */
const append = (dir: string, e: Entry) => fs.appendFileSync(path.join(dir, 'log.jsonl'), '\n' + JSON.stringify(e) + '\n', { mode: 0o600 });

/** Builds the log line for one output. Holds hashes, never the output, command or path. */
export function toEntry(ev: Extract<HookEvent, { type: 'output' }>, c: Config, history: Entry[], label: () => string, ms: number, t = new Date().toISOString(), trim?: (label: string, d: (file: string) => Decision) => Decision | null): LogEntry {
  const o = ev.output, hash = sha(o.body ?? o.text), long = estTokens(o.text.length) > c.labelMin, name = long ? label() : null;
  const done = trim?.(name ?? 'T0', (file) => decide(o, c, history, hash, name ?? 'T0', file)) ?? null;
  const { text: _text, ...d } = done ?? decide(o, c, history, hash);
  return {
    v: 1, type: 'output', t, session: ev.session, harness: ev.harness, agent: o.agent,
    label: name,
    tool: o.tool, kind: o.kind, ...d, full: estTokens(o.fullChars), sized: o.sized, hash, key: o.key ? sha(o.key) : null,
    failed: o.failed, spilled: o.spilled, readsArchive: o.readsArchive, printsFiles: o.kind === 'shell' && printsFiles(o.key ?? ''), id: o.id, ms: Math.round(ms * 10) / 10, ...(done ? { on: true as const } : {}),
  };
}

/** Logs one event. With `on`, returns the replacement for an output that a rule trims. */
export function record(ev: HookEvent, c: Config, on = false): unknown {
  if (ev.type === 'ignore') return;
  const store = storeDir(findRoot(ev.cwd)), dir = ensure(store, ev.session);
  if (ev.type !== 'output') {
    append(dir, { v: 1, type: ev.type, t: new Date().toISOString(), session: ev.session, harness: ev.harness, transcript: ev.transcript });
    if (ev.type === 'meta') prune(store, dir);
    return;
  }
  // Two install routes, or Copilot loading both hook files, fire twice for one call. The first claims it.
  const mine = ev.output.id && path.join(dir, 'claims', `id-${sha(ev.output.id).slice(0, 32)}`);
  if (mine && !claim(mine)) return;
  try { return recordOutput(ev, c, dir, on); } catch (e) { if (mine) fs.rmSync(mine, { force: true }); throw e; }
}

function recordOutput(ev: Extract<HookEvent, { type: 'output' }>, c: Config, dir: string, on: boolean): unknown {
  const history = readLog(dir);
  if (ev.transcript && !history.some((e) => e.type !== 'output' && e.transcript === ev.transcript))
    append(dir, { v: 1, type: 'meta', t: new Date().toISOString(), session: ev.session, harness: ev.harness, transcript: ev.transcript });
  let replacement: unknown;
  const trim = !on || !ev.replace ? undefined : (label: string, d: (file: string) => Decision): Decision | null => {
    const file = path.join(dir, `${label}.txt`), x = d(file), r = x.text === undefined ? null : ev.replace!(x.text);
    if (r === null || r === undefined) return null;
    // The full output must be on disk before the model is sent less.
    if (x.rule !== 'repeat-read') { fs.writeFileSync(`${file}.tmp`, ev.output.text, { mode: 0o600 }); fs.renameSync(`${file}.tmp`, file); }
    replacement = r;
    return x;
  };
  append(dir, toEntry(ev, c, history, () => nextLabel(dir), performance.now(), undefined, trim));
  return replacement;
}

export function sessions(store: string): string[] {
  try {
    return fs.readdirSync(path.join(store, 's')).map((d) => path.join(store, 's', d))
      .filter((d) => fs.existsSync(path.join(d, 'log.jsonl')))
      .sort((a, b) => fs.statSync(path.join(a, 'log.jsonl')).mtimeMs - fs.statSync(path.join(b, 'log.jsonl')).mtimeMs);
  } catch { return []; }
}
function prune(store: string, current: string) {
  for (const d of sessions(store)) if (d !== current && Date.now() - fs.statSync(path.join(d, 'log.jsonl')).mtimeMs > WEEK) fs.rmSync(d, { recursive: true, force: true });
}

/** Errors go to .ctxkeep/errors.log, or to the temp folder if that cannot be written. Never throws. */
export function logError(cwd: string, e: unknown): void {
  const line = `${new Date().toISOString()} ${String((e as Error)?.stack ?? e).slice(0, 2000)}\n`;
  for (const dir of [() => storeDir(findRoot(cwd)), () => os.tmpdir()]) {
    try {
      const d = dir();
      if (d !== os.tmpdir()) ensureStore(d);
      fs.appendFileSync(path.join(d, d === os.tmpdir() ? 'ctxkeep-errors.log' : 'errors.log'), line, { mode: 0o600 });
      return;
    } catch { /* try the next place */ }
  }
}
