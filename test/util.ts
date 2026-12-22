import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export const CLI = path.resolve('dist/ctxkeep.mjs');
export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ctxkeep-test-'));
const env = (extra: Record<string, string>) => { const { CLAUDE_PROJECT_DIR: _a, CTXKEEP: _b, CTXKEEP_DIR: _c, ...e } = process.env; return { ...e, ...extra }; };
export const run = (args: string[], input: string, extra: Record<string, string> = {}, cwd = process.cwd()) =>
  spawnSync(process.execPath, [CLI, ...args], { input, env: env(extra), cwd, encoding: 'utf8' });
export const runAsync = (input: string, extra: Record<string, string>) => new Promise<{ code: number | null; out: string }>((res) => {
  const p = spawn(process.execPath, [CLI, 'hook'], { env: env(extra) });
  let out = '';
  p.stdout.on('data', (d) => (out += d)); p.on('close', (code) => res({ code, out })); p.stdin.end(input);
});
export const log = (dir: string, session: string) => fs.readFileSync(path.join(dir, 's', session, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
export const fixtures = (d: string) => fs.readdirSync(`fixtures/${d}`).map((f) => [f, fs.readFileSync(`fixtures/${d}/${f}`, 'utf8')] as const);
export const bash = (id: string, stdout: string, extra = {}) => JSON.stringify({ session_id: 's1', cwd: '/', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: `cmd-${id}` }, tool_response: { stdout, stderr: '' }, tool_use_id: id, ...extra });
export const read = (id: string, content: string, extra = {}) => JSON.stringify({ session_id: 's1', cwd: '/', hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: '/a.ts' }, tool_response: { type: 'text', file: { filePath: '/a.ts', content, startLine: 1 } }, tool_use_id: id, ...extra });
