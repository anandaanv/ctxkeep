import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseHook } from '../src/adapters/copilot.ts';
import { parseHook as parseClaude } from '../src/adapters/claude-code.ts';
import { DEFAULTS, loadConfig } from '../src/core/config.ts';
import { decide, printsFiles } from '../src/core/rules.ts';
import type { ToolOutput } from '../src/core/types.ts';
import { bash, run, tmp } from './util.ts';

const out = (o: Partial<ToolOutput>): ToolOutput => ({ id: 'x', agent: 'main', tool: 'Bash', kind: 'shell', text: '', sized: true, failed: false, replaceable: true, spilled: false, fullChars: 0, readsArchive: false, ...o });
const rule = (o: Partial<ToolOutput>) => decide(out(o), DEFAULTS, [], 'h').rule;
const LONG = Array.from({ length: 1000 }, () => 'x'.repeat(19)).join('\n'); // 19,999 characters: 5,000 tokens

test('rules', () => {
  assert.equal(rule({ text: LONG }), 'shell');
  assert.equal(rule({ text: LONG, failed: true, replaceable: false }), 'blocked-failed-shell');
  assert.equal(rule({ text: LONG, readsArchive: true }), 'pass-archive');
  assert.equal(rule({ text: LONG, spilled: true }), 'pass-harness-shortened');
  assert.equal(rule({ text: LONG, sized: false }), 'pass-unsized');
  assert.equal(rule({ text: 'x'.repeat(20000) }), 'pass-long-lines');
  assert.equal(rule({ text: LONG, kind: 'read' }), 'pass');
  assert.equal(rule({ text: LONG, kind: 'mcp' }), 'mcp');
  assert.equal(rule({ text: 'x'.repeat(15000), kind: 'mcp' }), 'pass');
});

test('files printed through the shell pass, logs and anything that runs do not', () => {
  const yes = ['cat a.ts', 'cd x && cat a.ts b.ts', "sed -n '1,80p' src/a.ts", 'cat a | head -50', 'head -c 100 f; tail f', 'echo x; cat a.ts 2>/dev/null',
    'cat a.py b.py; grep -rn "__getattr__" src', 'cat a; grep -n "mypy\\|pyright\\|typing" p.toml | head -30; ls t', "sed -n '/def a/,/def b/p' a.py; git ls-files x", 'for f in a b; do cat $f; done', '(cat a; cat b)', 'cat a; git diff --stat; git log --oneline | head -3'];
  const no = ['npm test', 'npm test | tail -50', 'cat a && npm test', 'cat > f <<E\nx\nE', "sed -i 's/a/b/' f", 'git log', 'echo hi', 'cat a > b', 'cat', '', 'cat build.log', 'tail -500 /tmp/x.output',
    'cat a; git diff', 'grep -rn x src', 'cat $(make list)', 'cat a | sh', 'cat a; find . -exec rm {} +'];
  for (const c of yes) { assert.ok(printsFiles(c), c); assert.equal(rule({ text: LONG, key: c }), 'pass-file-print', c); }
  for (const c of no) { assert.ok(!printsFiles(c), c); assert.equal(rule({ text: LONG, key: c }), 'shell', c); }
});

test('reading a saved output counts as a read-back, by relative path too', () => {
  for (const command of ['sed -n 45,110p .ctxkeep/s/*/T8.txt', 'cat /r/.ctxkeep/s/a/T1.txt']) {
    const e = parseClaude({ hook_event_name: 'PostToolUse', session_id: 's', cwd: '/', tool_name: 'Bash', tool_use_id: 'x', tool_input: { command }, tool_response: { stdout: 'a', stderr: '' } });
    assert.ok(e.type === 'output' && e.output.readsArchive, command);
  }
});

test('bad config values fall back, and a zero tail keeps no tail', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'ctxkeep.json'), JSON.stringify({ errorPatterns: ['('], shellTail: 0, shellHead: 'x' }));
  const c = loadConfig(root);
  assert.deepEqual([c.errorPatterns, c.shellTail, c.shellHead], [DEFAULTS.errorPatterns, 0, 40]);
  assert.equal(decide(out({ text: LONG }), c, [], 'h').rule, 'shell');
});

test('Copilot compaction ends repeat detection', () => {
  assert.equal(parseHook({ sessionId: 's', cwd: '/', trigger: 'auto', transcriptPath: '/t' }).type, 'compact');
});

// Hand count. One 5,000-token shell output, then 3 calls on Opus 5.6 with 1-hour cache writes.
//   Kept: 120 lines of 19 characters joined by 119 newlines = 2,399 characters = 600 tokens. Gross = 4,400.
//   Notice: "[ctxkeep T000] 880 of 1000 lines hidden. Full output: .ctxkeep/s/00000000/T000.txt" (82) + newline
//   + "Search or read that file by line range if you need more. Do not rerun the command." (82) = 165 = 42 tokens. Net = 4,358.
//   Cost: 4,358 x ($8 write + 2 x $0.20 read) / 1M = $0.0366.
//   Actual: call 1: 100 in, 10 out. calls 2-4: 10 in, 1,000 write (1 h), 5,000 read, 10 out.
//   = (130 x 4 + 3,000 x 8 + 15,000 x 0.2 + 40 x 20) / 1M = $0.02832.
const call = (id: string, input: number, w: number, r: number, content: unknown[]) => ({ type: 'assistant', message: { id, role: 'assistant', model: 'claude-opus-5-6', content, usage: { input_tokens: input, cache_creation_input_tokens: w, cache_creation: { ephemeral_1h_input_tokens: w }, cache_read_input_tokens: r, output_tokens: 10 } } });
const session = [
  { type: 'user', message: { role: 'user', content: 'go' } },
  call('m1', 100, 0, 0, [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'cmd-a' } }]),
  { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: LONG }] } },
  call('m2', 10, 1000, 5000, [{ type: 'text', text: 'x' }]),
  call('m2', 10, 1000, 5000, [{ type: 'text', text: 'the same call, written as a second line' }]),
  call('m3', 10, 1000, 5000, []), call('m4', 10, 1000, 5000, []),
].map((x) => JSON.stringify(x)).join('\n');

test('report totals match the hand-counted session, from the hook log and from replay', () => {
  const dir = tmp(), file = path.join(dir, 't.jsonl'), env = { CTXKEEP_DIR: path.join(dir, 'k') };
  fs.writeFileSync(file, session);
  run(['hook'], bash('a', LONG, { transcript_path: file }), env);
  for (const args of [['report', '--json'], ['report', '--all', '--json'], ['replay', file, '--json']]) {
    const s = JSON.parse(run(args, '', env).stdout);
    assert.equal(s.grossTokensRemoved.value, 4400);
    assert.equal(s.overheadTokens.value, 42);
    assert.equal(s.netTokensSaved.value, 4358);
    assert.equal(s.netCostSavedUsd.value, 0.0366);
    assert.equal(s.actualCostUsd.value, 0.0283);
    assert.equal(s.actualUsage.apiCalls.value, 4);
    assert.equal(s.actualUsage.cacheWrite1h.value, 3000);
    assert.equal(s.netTokensSaved.basis, 'estimated');
    assert.equal(s.actualUsage.cacheRead.basis, 'real');
  }
});

test('without a transcript the report gives tokens and says what it cannot know', () => {
  const env = { CTXKEEP_DIR: tmp() };
  run(['hook'], bash('a', LONG, { transcript_path: '/gone.jsonl' }), env);
  const s = JSON.parse(run(['report', '--json'], '', env).stdout);
  assert.equal(s.netTokensSaved.value, 4358);
  assert.equal(s.netCostSavedUsd.value, null);
  assert.equal(s.actualUsage.input.basis, 'not measurable');
  assert.match(run(['report'], '', env).stdout, /\[estimated\]/);
});

test('--all adds sessions up, and an unknown model reports tokens only', () => {
  const dir = tmp(), env = { CTXKEEP_DIR: path.join(dir, 'k') }, file = path.join(dir, 't.jsonl');
  fs.writeFileSync(file, session.replaceAll('claude-opus-5-6', 'some-model'));
  run(['hook'], bash('a', LONG, { transcript_path: file }), env);
  run(['hook'], bash('b', LONG, { session_id: 's2' }), env);
  const s = JSON.parse(run(['report', '--all', '--json'], '', env).stdout);
  assert.equal(s.sessions, 2);
  assert.equal(s.netTokensSaved.value, 8716);
  assert.equal(s.netCostSavedUsd.value, null);
  assert.equal(s.actualCostUsd.value, null);
});

test('Copilot session files give real usage', () => {
  const s = JSON.parse(run(['replay', 'fixtures/transcripts/copilot-session/events.jsonl', '--json'], '').stdout);
  assert.deepEqual([s.actualUsage.apiCalls.value, s.actualUsage.input.value, s.actualUsage.cacheRead.value, s.actualUsage.output.value], [16, 160, 16000, 80]);
});
