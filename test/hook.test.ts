import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CLI, bash, fixtures, log, read, run, runAsync, tmp } from './util.ts';

const SILENT = (r: { status: number | null; stdout: string }, what: string) => { assert.equal(r.status, 0, what); assert.equal(r.stdout, '', what); };

test('every recorded payload is logged, and the hook prints nothing', () => {
  for (const [set, want] of [['claude-code', 14], ['copilot', 15], ['copilot-claude-hooks', 13]] as const) {
    const dir = tmp();
    for (const [f, body] of fixtures(set)) SILENT(run(['hook'], body, { CTXKEEP_DIR: dir }), f);
    const outs = log(dir, '00000000-0000-4000-8000-000000000000').filter((e) => e.type === 'output');
    assert.equal(outs.length, want, set);
    assert.ok(outs.every((e) => e.sized && e.ms > 0 && e.hash.length === 64), set);
    assert.ok(!fs.existsSync(path.join(dir, 'errors.log')), set);
  }
});

test('hook estimates match what the recorded session really sent', () => {
  const dir = tmp();
  for (const [, body] of fixtures('claude-code')) run(['hook'], body, { CTXKEEP_DIR: dir });
  const sent = new Map<string, number>();
  for (const l of fs.readFileSync('fixtures/transcripts/claude-code.jsonl', 'utf8').trim().split('\n').map((x) => JSON.parse(x)))
    if (Array.isArray(l.message.content)) for (const b of l.message.content) if (b.type === 'tool_result') sent.set(b.tool_use_id, (typeof b.content === 'string' ? b.content : b.content.map((x: { text: string }) => x.text).join('\n')).length);
  for (const e of log(dir, '00000000-0000-4000-8000-000000000000')) if (e.type === 'output') {
    const real = Math.ceil(sent.get(e.id)! / 4), slack = e.spilled ? 200 : e.failed ? 130 : 2;
    assert.ok(Math.abs(real - e.original) <= slack, `${e.tool} ${e.id}: logged ${e.original}, sent ${real}`);
  }
});

test('bad input, an unusable folder and unknown shapes exit 0 with no output', () => {
  const dir = tmp(), blocked = path.join(dir, 'file');
  fs.writeFileSync(blocked, '');
  for (const body of ['', 'nope', 'null', '[]', '{}', '{"hook_event_name":"PostToolUse"}', '"x"', bash('a', 'x').slice(0, 40)]) SILENT(run(['hook'], body, { CTXKEEP_DIR: dir }), body);
  SILENT(run(['hook'], bash('a', 'x'), { CTXKEEP_DIR: path.join(blocked, 'sub') }), 'unusable folder');
  for (const r of [null, 5, [], {}, { stdout: 7 }, 'text']) for (const tool_name of ['Bash', 'Read', 'mcp__x__y', 'Edit', 'New'])
    SILENT(run(['hook'], JSON.stringify({ ...JSON.parse(bash(`${tool_name}${JSON.stringify(r)}`, '')), tool_name, tool_response: r }), { CTXKEEP_DIR: dir }), tool_name);
  assert.match(fs.readFileSync(path.join(dir, 'errors.log'), 'utf8'), /no tool_name or session_id/);
});

test('a deleted working directory still exits 0 and logs', () => {
  const dir = tmp(), gone = tmp();
  const r = spawnSync('bash', ['-c', 'cd "$1" && rmdir "$1" && exec "$2" "$3" hook', '-', gone, process.execPath, CLI], { input: bash('a', 'x'), env: { ...process.env, CTXKEEP: '', CTXKEEP_DIR: dir }, encoding: 'utf8' });
  SILENT(r, 'deleted cwd'); assert.equal(r.stderr, '');
  assert.equal(log(dir, 's1').filter((e) => e.type === 'output').length, 1);
});

test('the store recovers from what a full disk leaves behind', () => {
  const dir = tmp(), s = path.join(dir, 's', 's1');
  fs.mkdirSync(s, { recursive: true });
  fs.writeFileSync(path.join(dir, '.gitignore'), '');
  fs.writeFileSync(path.join(s, 'log.jsonl'), '{"v":1,"type":"outp');
  SILENT(run(['hook'], bash('a', 'x'), { CTXKEEP_DIR: dir }), 'cut line');
  assert.equal(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), '*\n');
  assert.match(fs.readFileSync(path.join(s, 'log.jsonl'), 'utf8'), /^.*\n.*"type":"output".*$/m);
  // An append that fails gives the claim back, so another install can still log the call.
  fs.rmSync(path.join(s, 'log.jsonl')); fs.mkdirSync(path.join(s, 'log.jsonl'));
  SILENT(run(['hook'], bash('b', 'x'), { CTXKEEP_DIR: dir }), 'append fails');
  fs.rmdirSync(path.join(s, 'log.jsonl'));
  SILENT(run(['hook'], bash('b', 'x'), { CTXKEEP_DIR: dir }), 'retry');
  assert.equal(log(dir, 's1').filter((e) => e.type === 'output' && e.id === 'b').length, 1);
});

test('a stalled payload ends at the 2-second limit', async () => {
  const { spawn } = await import('node:child_process');
  const p = spawn(process.execPath, [CLI, 'hook'], { env: { ...process.env, CTXKEEP_DIR: tmp() } }), t = Date.now();
  p.stdin.write('{');
  const code = await new Promise((r) => p.on('close', r));
  assert.equal(code, 0);
  assert.ok(Date.now() - t < 3500);
});

test('CTXKEEP=off writes nothing', () => {
  const dir = path.join(tmp(), 'x');
  SILENT(run(['hook'], bash('a', 'x'), { CTXKEEP_DIR: dir, CTXKEEP: 'off' }), 'off');
  assert.ok(!fs.existsSync(dir));
});

test('ten parallel calls get ten labels and a valid log', async () => {
  const dir = tmp(), out = 'line of text\n'.repeat(400);
  const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => runAsync(bash(`p${i}`, out), { CTXKEEP_DIR: dir })));
  assert.ok(rs.every((r) => r.code === 0 && r.out === ''));
  const labels = log(dir, 's1').filter((e) => e.type === 'output').map((e) => e.label);
  assert.equal(new Set(labels).size, 10);
  assert.ok(!labels.includes(null));
});

test('the same call seen by two installs is logged once', async () => {
  const dir = tmp();
  await Promise.all([1, 2, 3].map(() => runAsync(bash('dup', 'x'), { CTXKEEP_DIR: dir })));
  assert.equal(log(dir, 's1').filter((e) => e.type === 'output').length, 1);
});

test('repeat reads: changed, compacted, subagent and ranged reads never count as repeats', () => {
  const dir = tmp(), text = 'const a = 1; // some code\n'.repeat(100), go = (b: string) => run(['hook'], b, { CTXKEEP_DIR: dir });
  go(read('1', text)); go(read('2', text)); go(read('3', text.replace('1', '2'))); go(read('4', text));
  go(read('5', text, { agent_id: 'sub' })); go(read('6', text, { tool_input: { file_path: '/a.ts', offset: 5 } }));
  go(JSON.stringify({ session_id: 's1', cwd: '/', hook_event_name: 'SessionStart', source: 'compact' }));
  go(read('7', text)); go(read('8', text));
  assert.deepEqual(log(dir, 's1').filter((e) => e.type === 'output').map((e) => e.rule), ['pass', 'repeat-read', 'pass', 'pass', 'pass', 'pass', 'pass', 'repeat-read']);
});

test('the log holds no output, command or path, and git ignores the folder', () => {
  const dir = tmp();
  run(['hook'], bash('a', 'hunter2 '.repeat(900), { tool_input: { command: 'cat /secret/path' } }), { CTXKEEP_DIR: dir });
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 's/s1/log.jsonl'), 'utf8'), /hunter2|secret/);
  assert.equal(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), '*\n');
  assert.equal(fs.statSync(path.join(dir, 's/s1')).mode & 0o777, 0o700);
});

const on = (body: string, dir: string, extra = {}) => { const r = run(['hook', '--on'], body, { CTXKEEP_DIR: dir, ...extra }); assert.equal(r.status, 0); return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput : null; };
const lines = Array.from({ length: 1000 }, (_, i) => (i === 500 ? 'E  error: boom' : `line ${i} ${'x'.repeat(12)}`)).join('\n');

test('--on trims a shell output, keeps its shape and archives it byte for byte', () => {
  const dir = tmp(), r = on(bash('a', lines, { tool_response: { stdout: lines, stderr: '', interrupted: false, isImage: false } }), dir), file = path.join(dir, 's/s1/T1.txt');
  assert.equal(fs.readFileSync(file, 'utf8'), lines);
  assert.deepEqual(Object.keys(r), ['stdout', 'stderr', 'interrupted', 'isImage']);
  for (const want of ['line 0 ', 'line 39 ', 'error: boom', 'line 999 ', `[ctxkeep T1] 879 of 1000 lines hidden. Full output: ${file}`]) assert.ok(r.stdout.includes(want), want);
  assert.ok(!r.stdout.includes('line 41 '));
  assert.equal(on(bash('b', lines, { tool_input: { command: `cat ${file.replace(dir, '/r/.ctxkeep')}` } }), dir), null, 'reading the archive passes');
  assert.equal(on(bash('c', 'short'), dir), null);
  assert.deepEqual(log(dir, 's1').filter((e) => e.type === 'output').map((e) => !!e.on), [true, false, false]);
});

test('--on points at an identical read, and trims MCP text but not images', () => {
  const dir = tmp(), text = 'const a = 1; // some code\n'.repeat(100), mcp = (id: string, tool_response: unknown) => bash(id, '', { tool_name: 'mcp__x__y', tool_response });
  assert.equal(on(read('1', text), dir), null);
  assert.match(on(read('2', text), dir).file.content, /Unchanged since your last read/);
  const big = 'word '.repeat(6000);
  assert.ok(on(mcp('3', [{ type: 'text', text: big }]), dir)[0].text.length < 4400);
  assert.equal(typeof on(mcp('4', big), dir), 'string');
  assert.equal(on(mcp('5', [{ type: 'text', text: big }, { type: 'image', data: '' }]), dir), null);
});

test('--on sends the original when it cannot archive, when failed, spilled or observing', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 's/s1/T1.txt.tmp'), { recursive: true });
  assert.equal(on(bash('a', lines), dir), null, 'archive fails');
  assert.equal(on(bash('b', '', { hook_event_name: 'PostToolUseFailure', error: lines }), dir), null, 'failed');
  assert.equal(on(bash('c', '', { tool_response: { stdout: lines, stderr: '', persistedOutputPath: '/p', persistedOutputSize: 9e5 } }), dir), null, 'spilled');
  assert.equal(on(bash('d', lines), dir, { CTXKEEP: 'observe' }), null, 'observing');
});
