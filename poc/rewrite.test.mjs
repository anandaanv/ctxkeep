import assert from 'node:assert/strict';
import { test } from 'node:test';
import { citations, rewrite } from './rewrite.mjs';

const big = (p) => Array.from({ length: 200 }, (_, i) => `${p} line ${i + 1} of some text`).join('\n');
const use = (id, text) => ({ role: 'assistant', content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id, name: 'Bash', input: {} }] });
const res = (id, content, extra = {}) => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] });
const body = (messages) => ({ model: 'm', tools: [{ name: 'Bash' }], system: [{ type: 'text', text: 's', cache_control: { type: 'ephemeral', ttl: '1h' } }], messages: messages.map((m, i) => (i === messages.length - 1 && Array.isArray(m.content) ? { ...m, content: m.content.map((b, j) => (j === m.content.length - 1 ? { ...b, cache_control: { type: 'ephemeral', ttl: '1h' } } : b)) } : m)) });
const all = [{ role: 'user', content: 'go' }, use('1'), res('1', big('a')), use('2', '<keep>T1 10-12, 40</keep>'), res('2', big('b')), use('3', 'no citation'), res('3', 'short'), use('4'), res('4', big('c')), use('5', '<keep>T3 none</keep>'), res('5', big('d'))];
const plain = (ms) => JSON.stringify(ms.map((m) => ({ ...m, content: Array.isArray(m.content) ? m.content.map(({ cache_control, ...b }) => b) : m.content })));

test('everything in front of the marker is byte-identical in the next request', () => {
  for (let n = 3; n + 2 <= all.length; n += 2) {
    const now = rewrite(body(all.slice(0, n))).body.messages, later = rewrite(body(all.slice(0, n + 2))).body.messages;
    const mark = now.findLastIndex((m) => Array.isArray(m.content) && m.content.some((b) => b.cache_control));
    assert.equal(plain(now.slice(0, mark + 1)), plain(later.slice(0, mark + 1)), `after ${n} messages`);
  }
});
test('a new output is shown in full behind the marker, then only the cited lines stay', () => {
  const first = rewrite(body(all.slice(0, 3))).body.messages;
  assert.match(first[2].content[0].content, /200\ta line 200/); assert.ok(first[1].content[0].cache_control); assert.ok(!first[2].content[0].cache_control);
  const { body: b, stats } = rewrite(body(all)), t = (i) => b.messages[i].content[0].content;
  assert.deepEqual(t(2).split('\n').slice(1), ['10\ta line 10 of some text', '11\ta line 11 of some text', '12\ta line 12 of some text', '40\ta line 40 of some text']);
  assert.match(t(4), /200\tb line 200/, 'an output that was not cited stays whole');
  assert.equal(t(6), 'short'); assert.match(t(8), /^\[ctxkeep T3\] 0 of 200/);
  assert.deepEqual([stats.fresh, stats.dropped, stats.uncited], [1, 2, 1]);
});
test('only the reply that saw a cut output in full loses its thinking', () => {
  const think = (m, t) => ({ ...m, content: [{ type: 'thinking', thinking: t, signature: t }, ...m.content] });
  const ms = [{ role: 'user', content: 'go' }, think(use('1'), 'a'), res('1', big('a')), think(use('2', '<keep>T1 1</keep>'), 'b'), res('2', big('b')), think(use('3', 'not cited'), 'c'), res('3', 'short'), think(use('4'), 'd'), res('4', 'x')];
  assert.equal(JSON.stringify(rewrite(body(ms)).body.messages).match(/"thinking":"."/g).join(), ['a', 'c', 'd'].map((x) => `"thinking":"${x}"`).join());
});
test('failed outputs, images and side requests are left alone', () => {
  const img = [{ type: 'image', source: {} }];
  const b = rewrite(body([{ role: 'user', content: 'go' }, use('1'), res('1', big('a'), { is_error: true }), use('2'), res('2', img)])).body.messages;
  assert.equal(b[2].content[0].content, big('a')); assert.equal(b[4].content[0].content, img);
  const side = { model: 'm', messages: [res('1', big('a'))] }; assert.equal(rewrite(side).body, side);
});
test('never more than four markers, and the lifetime can be changed', () => {
  const b = rewrite(body(all), { ttl: '5m' }).body, marks = [...b.system, ...b.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []))].filter((x) => x.cache_control);
  assert.ok(marks.length <= 4 && marks.every((m) => m.cache_control.ttl === '5m'));
});
test('line numbers of the Read tool are used as they are', () => {
  const read = Array.from({ length: 200 }, (_, i) => `   ${i + 301}\tcode ${i + 301} with some padding`).join('\n');
  const b = rewrite(body([{ role: 'user', content: 'go' }, use('1'), res('1', read), use('2', '<keep>T1 310-311</keep>'), res('2', 'x')])).body.messages;
  assert.deepEqual(b[2].content[0].content.split('\n').slice(1), ['   310\tcode 310 with some padding', '   311\tcode 311 with some padding']);
  assert.equal(citations({ content: '<keep>T1</keep> <keep>T2 junk</keep>' }).size, 0);
});
