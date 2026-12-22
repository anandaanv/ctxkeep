import { createHash } from 'node:crypto';
import type { Config } from './config.ts';
import type { Entry, ToolOutput } from './types.ts';

export const estTokens = (chars: number): number => Math.ceil(chars / 4);
export const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

/** `text` is what a trimmed output is replaced with; it is set only when the rule trims. */
export interface Decision { rule: string; original: number; sent: number; notice: number; text?: string }
/** Stands in for a real label and archive path when only the size matters. */
const SAMPLE = '.ctxkeep/s/00000000/T000.txt';

const PRINTS = /^(cat|head|tail|nl|bat)\s+\S|^sed\s+-\w*n\w*\s+\S/;
const LOOKS = /^(cat|head|tail|nl|bat|sed\s+-\w*n\w*|e?grep|rg|ls|find|wc|sort|uniq|cut|tr|pwd|git\s+(-C\s+\S+\s+)?(status|ls-files|check-ignore|grep|diff\s+--(stat|name-only)|log\s+--oneline))\b/;
/**
 * A command that prints files, alone or joined with other look-ups such as grep and ls. The model reads source this way and
 * mostly fetches what gets hidden straight back. Logs do not count, and neither does a command that also runs something else.
 */
export function printsFiles(command: string): boolean {
  if (/\.(log|out|output|jsonl)\b/.test(command)) return false;
  const c = command.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, 'q').replace(/\d?>\s*(&\d|\/dev\/null)/g, '');
  if (/[<>`]|\$\(|\s-(exec|execdir|delete|ok)\b/.test(c)) return false;
  const commands = c.split(/\s*(?:&&|\|\||[;\n])\s*/).map((p) => p.replace(/^[({\s]+|[)}\s]+$/g, '').replace(/^(do|then)\s+/, '')).filter((p) => p && !/^(cd|echo|printf|true|for|done|fi)\b|^#/.test(p));
  const stages = commands.map((p) => p.split(/\s*\|\s*/));
  return stages.some((p) => PRINTS.test(p[0]!)) && stages.flat().every((p) => LOOKS.test(p));
}

const notice = (label: string, file: string, hidden: number, total: number) =>
  `[ctxkeep ${label}] ${hidden} of ${total} lines hidden. Full output: ${file}\n` +
  'Search or read that file by line range if you need more. Do not rerun the command.';

function trimShell(text: string, c: Config, label: string, file: string): { body: string; notice: string } | null {
  const lines = text.split('\n');
  if (lines.length <= c.shellHead + c.shellTail) return null;
  const re = new RegExp(c.errorPatterns.join('|') || '(?!)', 'i');
  const middle = lines.slice(c.shellHead, lines.length - c.shellTail);
  const errors = middle.filter((l) => re.test(l)).slice(0, c.shellErrors);
  const body = [...lines.slice(0, c.shellHead), ...errors, ...lines.slice(lines.length - c.shellTail)].join('\n');
  return { body, notice: notice(label, file, middle.length - errors.length, lines.length) };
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

/** What trimming would do to one output. */
export function decide(o: ToolOutput, c: Config, history: Entry[], hash: string, label = 'T000', file = SAMPLE): Decision {
  const original = estTokens(o.text.length);
  const pass = (rule: string): Decision => ({ rule, original, sent: original, notice: 0 });
  if (!o.sized) return pass('pass-unsized');
  if (c.excludeTools.includes(o.tool)) return pass('pass-excluded');
  if (o.readsArchive) return pass('pass-archive');
  if (o.spilled) return pass('pass-harness-shortened');
  let rule = '', body = '', note = '';
  if (o.kind === 'read' && repeatOf(o, hash, history)) {
    rule = 'repeat-read';
    note = '[ctxkeep] Unchanged since your last read; the same lines are above in this conversation.';
  } else if (o.kind === 'shell' && original > c.shellLimit) {
    if (o.key && printsFiles(o.key)) return pass('pass-file-print');
    const t = trimShell(o.text, c, label, file);
    if (!t) return pass('pass-long-lines');
    rule = 'shell'; body = t.body; note = t.notice;
  } else if (o.kind === 'mcp' && original > c.mcpLimit) {
    rule = 'mcp'; body = o.text.slice(0, c.mcpKeep * 4); note = `[ctxkeep ${label}] Only the first ${body.length} of ${o.text.length} characters are shown. Full output: ${file}\nSearch or read that file if you need more.`;
  } else return pass('pass');
  const n = estTokens(note.length), sent = estTokens(body.length) + n;
  if (original - sent < c.minSaving) return pass('pass-small-saving');
  if (!o.replaceable) return pass(`blocked-failed-${rule}`);
  return { rule, original, sent, notice: n, text: body ? `${body}\n${note}` : note };
}
