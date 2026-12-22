import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bash, run, tmp } from './util.ts';

test('init keeps existing settings and running it twice changes nothing', () => {
  const home = tmp(), f = path.join(home, '.claude/settings.json');
  fs.mkdirSync(path.dirname(f));
  fs.writeFileSync(f, JSON.stringify({ model: 'x', hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'mine' }] }] } }));
  assert.equal(run(['init', '--user'], '', { HOME: home }).status, 0);
  const once = fs.readFileSync(f, 'utf8'), s = JSON.parse(once);
  assert.equal(s.model, 'x');
  assert.equal(s.hooks.PostToolUse.length, 2);
  assert.equal(s.hooks.PostToolUse[0].hooks[0].command, 'mine');
  run(['init', '--user'], '', { HOME: home });
  assert.equal(fs.readFileSync(f, 'utf8'), once);
});

test('init refuses to overwrite a settings file it cannot read', () => {
  const home = tmp(), f = path.join(home, '.claude/settings.json');
  fs.mkdirSync(path.dirname(f));
  fs.writeFileSync(f, '{ // comment');
  assert.equal(run(['init', '--user'], '', { HOME: home }).status, 1);
  assert.equal(fs.readFileSync(f, 'utf8'), '{ // comment');
});

test('init in a repository writes the committed files, and that copy works', () => {
  const root = tmp();
  assert.equal(run(['init', '--dir', root], '').status, 0);
  for (const f of ['.claude/settings.json', '.claude/ctxkeep/ctxkeep.mjs', '.github/hooks/ctxkeep.json']) assert.ok(fs.existsSync(path.join(root, f)), f);
  run(['hook'], bash('a', 'x'), { CLAUDE_PROJECT_DIR: root });
  assert.ok(fs.existsSync(path.join(root, '.ctxkeep/s/s1/log.jsonl')));
  run(['purge', '--dir', root], '');
  assert.ok(!fs.existsSync(path.join(root, '.ctxkeep/s')));
});

test('no runtime dependencies, and no secrets or personal details in fixtures', () => {
  assert.equal(JSON.parse(fs.readFileSync('package.json', 'utf8')).dependencies, undefined);
  const imports = [...fs.readFileSync('dist/ctxkeep.mjs', 'utf8').matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]!);
  assert.ok(imports.length && imports.every((i) => i.startsWith('node:')), imports.join());
  for (const f of fs.readdirSync('fixtures', { recursive: true, encoding: 'utf8' })) if (/\.jsonl?$/.test(f))
    assert.doesNotMatch(fs.readFileSync(path.join('fixtures', f), 'utf8'), /sk-[\w-]{16}|gh[pousr]_\w{20}|AKIA\w{12}|eyJ[\w-]{20}|Bearer |[\w.]+@[\w-]+\.\w+|\/root\/|scratchpad/, f);
});
