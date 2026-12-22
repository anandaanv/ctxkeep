import fs from 'node:fs';
import path from 'node:path';
import type { HookEvent, Kind, ToolOutput } from '../core/types.ts';
import type { Transcript } from '../core/transcript.ts';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// Shapes below were recorded from Claude Code 2.1.355; see docs/findings.md.
const PREVIEW = 2000, WRAPPER = 300;
const SPILL_DIR = /[\\/]tool-results[\\/]|[\\/]\.ctxkeep[\\/]s[\\/]/;
const SPILLED = /^(<persisted-output>|Error: result \([\d,]+ characters)/;

const spilledSize = (text: string) => Number(/^Error: result \(([\d,]+)/.exec(text)?.[1]?.replaceAll(',', '')) || 0;

const kindOf = (tool: string): Kind => (tool === 'Bash' ? 'shell' : tool === 'Read' ? 'read' : tool.startsWith('mcp__') ? 'mcp' : 'other');
const keyOf = (tool: string, input: unknown): string | undefined => {
  if (!isObj(input)) return undefined;
  if (tool === 'Read') return JSON.stringify([input.file_path, input.offset ?? null, input.limit ?? null]);
  if (tool === 'Bash') return str(input.command) || undefined;
  return undefined;
};
const blocksText = (v: unknown): string =>
  typeof v === 'string' ? v : Array.isArray(v) ? v.map((b) => (isObj(b) && b.type === 'text' ? str(b.text) : '')).join('\n') : '';
const readsArchive = (input: unknown) => SPILL_DIR.test(JSON.stringify(input ?? ''));

/** Rebuilds the text Claude Code will send for a successful call, from the hook's structured value. */
function render(tool: string, r: unknown): { text: string; body?: string; spilled?: boolean; full?: number } | null {
  if (tool === 'Bash' && isObj(r) && typeof r.stdout === 'string') {
    const all = [r.stdout, str(r.stderr)].filter(Boolean).join('\n');
    if (r.persistedOutputPath) return { text: ' '.repeat(Math.min(all.length, PREVIEW) + WRAPPER), spilled: true, full: Number(r.persistedOutputSize) || all.length, body: all };
    return { text: all };
  }
  if (tool === 'Read' && isObj(r) && isObj(r.file) && typeof r.file.content === 'string') {
    const start = Number(r.file.startLine) || 1;
    return { body: r.file.content, text: r.file.content.split('\n').map((l: string, i: number) => `${start + i}\t${l}`).join('\n') };
  }
  if (tool.startsWith('mcp__')) {
    const text = typeof r === 'string' || Array.isArray(r) ? blocksText(r) : isObj(r) ? JSON.stringify(r) : null;
    return text === null ? null : { text, spilled: SPILLED.test(text), full: spilledSize(text) || text.length };
  }
  if (tool === 'Grep' && isObj(r) && typeof r.content === 'string' && r.mode === 'content') return { text: r.content };
  if ((tool === 'Grep' || tool === 'Glob') && isObj(r) && Array.isArray(r.filenames)) return { text: r.filenames.join('\n') };
  if (typeof r === 'string') return { text: r };
  return null; // Edit, Write, Agent and others: the hook value is not what the model is sent.
}

/** The same value with its text replaced, in the shape Claude Code accepts. Null when text is not all it holds. */
function replace(tool: string, r: any, text: string): unknown {
  if (tool === 'Bash') return isObj(r) && !r.persistedOutputPath && !r.isImage ? { ...r, stdout: text, stderr: '' } : null;
  if (tool === 'Read') return isObj(r) && isObj(r.file) ? { ...r, file: { ...r.file, content: text } } : null;
  if (Array.isArray(r)) return r.every((b) => isObj(b) && b.type === 'text') ? [{ type: 'text', text }] : null;
  return text;
}

export function parseHook(p: Obj): HookEvent {
  const base = { harness: 'claude-code' as const, session: str(p.session_id), cwd: str(p.cwd) || process.cwd(), transcript: str(p.transcript_path) || undefined };
  if (p.hook_event_name === 'SessionStart') return { ...base, type: p.source === 'compact' ? 'compact' : 'meta' };
  const failed = p.hook_event_name === 'PostToolUseFailure';
  if (!failed && p.hook_event_name !== 'PostToolUse') return { type: 'ignore' };
  const tool = str(p.tool_name);
  if (!tool || !base.session) throw new Error('hook payload has no tool_name or session_id');
  const r = failed ? { text: str(p.error) } : render(tool, p.tool_response);
  const text = r?.text ?? '';
  return {
    ...base, type: 'output', replace: failed ? undefined : (t: string) => replace(tool, p.tool_response, t),
    output: {
      id: str(p.tool_use_id), agent: str(p.agent_id) || 'main', tool, kind: kindOf(tool), text, body: r?.body, sized: r !== null,
      key: keyOf(tool, p.tool_input), failed, replaceable: !failed, spilled: r?.spilled ?? false, fullChars: r?.full ?? text.length,
      readsArchive: readsArchive(p.tool_input),
    },
  };
}

/** Reads a Claude Code transcript and its subagent files. */
export function readTranscript(file: string): Transcript {
  const out: Transcript = { harness: 'claude-code', session: path.basename(file, '.jsonl'), events: [] };
  const files: [string, string][] = [[file, 'main']];
  const sub = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  if (fs.existsSync(sub)) for (const f of fs.readdirSync(sub)) { const m = /^agent-(.+)\.jsonl$/.exec(f); if (m) files.push([path.join(sub, f), m[1]!]); }
  for (const [f, agent] of files) {
    const uses = new Map<string, Obj>(), calls = new Map<string, Extract<Transcript['events'][number], { type: 'call' }>>();
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      let e: Obj;
      try { e = JSON.parse(line); } catch { continue; }
      if (!isObj(e)) continue;
      if (e.type === 'system' && e.subtype === 'compact_boundary') { out.events.push({ type: 'compact', agent }); continue; }
      const m = e.message;
      if (e.type === 'assistant' && isObj(m)) {
        if (Array.isArray(m.content)) for (const b of m.content) if (b?.type === 'tool_use') uses.set(b.id, b);
        const u = m.usage;
        if (!isObj(u) || m.model === '<synthetic>') continue;
        // One API call is written as several lines that repeat its usage; keep one, with the largest output count.
        const seen = calls.get(m.id);
        if (seen) { seen.output = Math.max(seen.output, u.output_tokens ?? 0); continue; }
        const write = u.cache_creation_input_tokens ?? 0, write1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
        const call = { type: 'call' as const, agent, model: str(m.model), input: u.input_tokens ?? 0, write5m: write - write1h, write1h, read: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
        calls.set(m.id, call); out.events.push(call);
      } else if (e.type === 'user' && isObj(m) && Array.isArray(m.content)) {
        for (const b of m.content) {
          if (b?.type !== 'tool_result') { if (b?.type === 'text') out.events.push({ type: 'noise', agent }); continue; }
          const use = uses.get(b.tool_use_id);
          if (!use) continue;
          if (Array.isArray(b.content) && b.content.some((x: Obj) => x?.type !== 'text')) out.events.push({ type: 'noise', agent });
          const text = blocksText(b.content), tool = str(use.name), spilled = SPILLED.test(text), failed = b.is_error === true;
          const output: ToolOutput = {
            id: b.tool_use_id, agent, tool, kind: kindOf(tool), text, sized: true, key: keyOf(tool, use.input), failed, replaceable: !failed, spilled,
            body: tool === 'Read' ? text.replace(/\n*<system-reminder>[\s\S]*$/, '').replace(/^ *\d+\t/gm, '') : undefined,
            fullChars: (spilled && (Number(e.toolUseResult?.persistedOutputSize) || spilledSize(text))) || text.length, readsArchive: readsArchive(use.input),
          };
          out.events.push({ type: 'output', agent, output });
        }
      } else if (e.type === 'user' && isObj(m)) out.events.push({ type: 'noise', agent });
    }
  }
  return out;
}
