import { createHash } from 'node:crypto';
import type { Config } from './config.ts';
import type { Entry, ToolOutput } from './types.ts';

export const estTokens = (chars: number): number => Math.ceil(chars / 4);
export const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

export interface Decision { rule: string; original: number; sent: number; notice: number }

const notice = (label: string, hidden: number, total: number) =>
  `[ctxkeep ${label}] ${hidden} of ${total} lines hidden. Full output: .ctxkeep/s/00000000/${label}.txt\n` +
  'Search or read that file by line range if you need more. Do not rerun the command.';

function trimShell(text: string, c: Config, label: string): { body: string; notice: string } | null {
  const lines = text.split('\n');
  if (lines.length <= c.shellHead + c.shellTail) return null;
  const re = new RegExp(c.errorPatterns.join('|') || '(?!)', 'i');
  const middle = lines.slice(c.shellHead, lines.length - c.shellTail);
  const errors = middle.filter((l) => re.test(l)).slice(0, c.shellErrors);
  const body = [...lines.slice(0, c.shellHead), ...errors, ...lines.slice(-c.shellTail)].join('\n');
  return { body, notice: notice(label, middle.length - errors.length, lines.length) };
}

/** Is an identical read still in context: same agent, sent in full, no compaction since? */
export function repeatOf(o: ToolOutput, hash: string, history: Entry[]): boolean {
  if (o.kind !== 'read' || !o.key || !o.body) return false;
  const key = sha(o.key);
  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i]!;
    if (e.type === 'compact') return false;
    // Only the newest read of this range counts: an older match may predate an edit.
    if (e.type === 'output' && e.agent === o.agent && e.key === key && e.rule !== 'repeat-read') return e.hash === hash && !e.failed && !e.spilled;
  }
  return false;
}

/** What trimming would do to one output. Never touches the output itself. */
export function decide(o: ToolOutput, c: Config, history: Entry[], hash: string, label = 'T000'): Decision {
  const original = estTokens(o.text.length);
  const pass = (rule: string): Decision => ({ rule, original, sent: original, notice: 0 });
  if (!o.sized) return pass('pass-unsized');
  if (c.excludeTools.includes(o.tool)) return pass('pass-excluded');
  if (o.readsArchive) return pass('pass-archive');
  if (o.spilled) return pass('pass-harness-shortened');
  let rule = '', body = '', note = '';
  if (o.kind === 'read' && repeatOf(o, hash, history)) {
    rule = 'repeat-read';
    note = `[ctxkeep] Unchanged since ${label}; the same lines are above in this conversation.`;
  } else if (o.kind === 'shell' && original > c.shellLimit) {
    const t = trimShell(o.text, c, label);
    if (!t) return pass('pass-long-lines');
    rule = 'shell'; body = t.body; note = t.notice;
  } else if (o.kind === 'mcp' && original > c.mcpLimit) {
    rule = 'mcp'; body = o.text.slice(0, c.mcpKeep * 4); note = notice(label, 0, 0);
  } else return pass('pass');
  const n = estTokens(note.length), sent = estTokens(body.length) + n;
  if (original - sent < c.minSaving) return pass('pass-small-saving');
  if (!o.replaceable) return pass(`blocked-failed-${rule}`);
  return { rule, original, sent, notice: n };
}
