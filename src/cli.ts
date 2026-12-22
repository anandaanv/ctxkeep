import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bundled from '../prices.json' with { type: 'json' };
import * as claude from './adapters/claude-code.ts';
import * as copilot from './adapters/copilot.ts';
import { DEFAULTS, loadConfig } from './core/config.ts';
import { init } from './core/init.ts';
import { add, empty, format, replay, summarise, type Prices } from './core/report.ts';
import { findRoot, logError, readLog, record, sessions, storeDir } from './core/store.ts';
import { harnessOf } from './core/transcript.ts';

const USAGE = `usage: ctxkeep <command>
  hook                     read one hook payload on stdin and log it (observe mode; prints nothing)
  report [--all] [--json]  savings for the latest session, or for every logged session
  replay <file...> [--json]  the same report for existing transcripts, no hook needed
  init [--user] [--on]     install into this repository, or for every repository of this user;
                           --on really trims (experimental, Claude Code only), otherwise it only measures
  purge                    delete .ctxkeep/s and errors.log
options: --dir <path> project to use, --prices <file> price list to use`;

/** Exits 0 whatever happens. Observe mode prints nothing, so the harness keeps the original output; so does any error with --on. */
function hook(on: boolean): void {
  process.exitCode = 0;
  if (process.env.CTXKEEP === 'off') return;
  let cwd = '/';
  try { cwd = process.cwd(); } catch { /* the working directory was deleted; the payload names one */ }
  setTimeout(() => { logError(cwd, new Error('hook hit its 2-second limit')); process.exit(0); }, 2000);
  process.stdin.on('error', () => process.exit(0));
  const chunks: Buffer[] = [];
  process.stdin.on('data', (c) => chunks.push(c));
  process.stdin.on('end', () => {
    try {
      const p = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (typeof p !== 'object' || p === null) throw new Error('hook payload is not an object');
      if (typeof p.cwd === 'string') cwd = p.cwd;
      const isCopilot = 'sessionId' in p || 'tool_result' in p;
      const updatedToolOutput = record((isCopilot ? copilot : claude).parseHook(p), loadConfig(findRoot(cwd)), on && process.env.CTXKEEP !== 'observe');
      if (updatedToolOutput !== undefined) fs.writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput } }));
    } catch (e) { logError(cwd, e); }
    process.exit(0);
  });
}

const load = (file: string) => (harnessOf(file) === 'copilot' ? copilot : claude).readTranscript(file);

function main(argv: string[]): void {
  const opt = (n: string) => { const i = argv.indexOf(n); return i < 0 ? undefined : argv.splice(i, 2)[1]; };
  const flag = (n: string) => { const i = argv.indexOf(n); return i >= 0 && !!argv.splice(i, 1); };
  const cmd = argv.shift();
  if (cmd === 'hook') return hook(flag('--on'));
  const root = opt('--dir') ?? findRoot(process.cwd()), pf = opt('--prices'), prices: Prices = pf ? JSON.parse(fs.readFileSync(pf, 'utf8')) : bundled;
  const json = flag('--json'), T = empty(), show = () => { const s = summarise(T); console.log(json ? JSON.stringify(s, null, 2) : format(s)); };
  if (cmd === 'report') {
    const all = sessions(storeDir(root)), use = flag('--all') ? all : all.slice(-1);
    if (!use.length) throw new Error(`no logged sessions in ${storeDir(root)}`);
    for (const dir of use) {
      const log = readLog(dir), file = log.findLast((e) => e.type !== 'output' && e.transcript);
      const t = file && file.type !== 'output' && fs.existsSync(file.transcript!) ? load(file.transcript!) : null;
      add(T, log, t, prices, true);
    }
    show();
  } else if (cmd === 'replay' && argv.some((a) => a !== '--json')) {
    for (const f of argv) { const t = load(f); add(T, replay(t, fs.existsSync(path.join(root, 'ctxkeep.json')) ? loadConfig(root) : DEFAULTS), t, prices, false); }
    show();
  } else if (cmd === 'init') console.log(init(fileURLToPath(import.meta.url), flag('--user') ? 'user' : 'repo', root, flag('--on')).map((f) => `wrote ${f}`).join('\n'));
  else if (cmd === 'purge') for (const f of ['s', 'errors.log']) fs.rmSync(path.join(storeDir(root), f), { recursive: true, force: true });
  else { console.log(USAGE); if (cmd && !/^(--help|-h|help)$/.test(cmd)) process.exitCode = 1; }
}
try { main(process.argv.slice(2)); } catch (e) { 
  if (process.argv[2] === 'hook') process.exit(0);
  console.error(`ctxkeep: ${(e as Error).message}`); process.exitCode = 1;
}
