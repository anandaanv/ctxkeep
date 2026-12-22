import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Obj = Record<string, any>;
const EVENTS = ['PostToolUse', 'PostToolUseFailure', 'SessionStart'];
const mine = (h: Obj) => typeof h?.command === 'string' && /ctxkeep\.mjs"? hook/.test(h.command);

function readJson(file: string): Obj {
  if (!fs.existsSync(file)) return {};
  const v = JSON.parse(fs.readFileSync(file, 'utf8')); // A broken settings file must stop the install, not be overwritten.
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${file} is not a JSON object`);
  return v;
}
function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}
/** Adds the hook entries, keeping every other setting. Running it again changes nothing. */
export function mergeSettings(s: Obj, command: string): Obj {
  const hooks: Obj = { ...s.hooks };
  for (const e of EVENTS) {
    const kept = (hooks[e] ?? []).map((g: Obj) => ({ ...g, hooks: (g.hooks ?? []).filter((h: Obj) => !mine(h)) })).filter((g: Obj) => g.hooks.length);
    hooks[e] = [...kept, { hooks: [{ type: 'command', command, timeout: 5 }] }];
  }
  return { ...s, hooks };
}

/** user: every repository on this machine. repo: files to commit to one repository. */
export function init(self: string, scope: 'user' | 'repo', root: string, on = false): string[] {
  const base = path.join(scope === 'user' ? os.homedir() : root, '.claude');
  const tool = path.join(base, 'ctxkeep', 'ctxkeep.mjs'), settings = path.join(base, 'settings.json'), done = [tool, settings];
  const merged = mergeSettings(readJson(settings), (scope === 'user' ? `node "${tool}" hook` : 'node "$CLAUDE_PROJECT_DIR"/.claude/ctxkeep/ctxkeep.mjs hook') + (on ? ' --on' : ''));
  if (path.resolve(self) !== path.resolve(tool)) write(tool, fs.readFileSync(self, 'utf8'));
  write(settings, JSON.stringify(merged, null, 2) + '\n');
  if (scope === 'repo') {
    const h = [{ type: 'command', bash: 'node .claude/ctxkeep/ctxkeep.mjs hook', timeoutSec: 5 }], file = path.join(root, '.github', 'hooks', 'ctxkeep.json');
    write(file, JSON.stringify({ version: 1, hooks: { postToolUse: h, postToolUseFailure: h, preCompact: h, agentStop: h } }, null, 2) + '\n');
    done.push(file);
  }
  return done;
}
