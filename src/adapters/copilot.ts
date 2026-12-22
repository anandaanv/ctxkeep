import fs from 'node:fs';
import path from 'node:path';
import type { HookEvent, Kind, ToolOutput } from '../core/types.ts';
import type { Transcript } from '../core/transcript.ts';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// Shapes below were recorded from Copilot CLI 1.0.129; see docs/findings.md.
const SPILLED = /^Output too large to read at once \(([\d.]+) (B|KB|MB)\)/;
const SPILL_FILE = /copilot-tool-output|[\\/]\.ctxkeep[\\/]s[\\/]/;
const BUILTIN = new Set(['bash', 'read_bash', 'stop_bash', 'list_bash', 'powershell', 'view', 'read', 'create', 'write', 'edit', 'skill', 'sql', 'grep', 'glob', 'task',
  'session_store_sql', 'read_agent', 'list_agents', 'write_agent', 'fetch_copilot_cli_documentation', 'run_dynamic_workflow', 'dynamic_workflows_manage']);
function kindOf(tool: string): Kind {
  const t = tool.toLowerCase();
  if (t === 'bash' || t === 'powershell') return 'shell';
  if (t === 'view' || t === 'read') return 'read';
  return !BUILTIN.has(t) && t.includes('-') ? 'mcp' : 'other'; // MCP tools are named <server>-<tool>.
}
function build(id: string, tool: string, input: unknown, text: string, failed: boolean): ToolOutput {
  const kind = kindOf(tool), a = isObj(input) ? input : {}, m = SPILLED.exec(text);
  const unit = { B: 1, KB: 1024, MB: 1024 ** 2 }[m?.[2] as 'B' | 'KB' | 'MB'] ?? 0;
  return {
    id, agent: 'main', tool, kind, text, body: kind === 'read' ? text : undefined, sized: true, failed, replaceable: !failed, spilled: m !== null,
    key: kind === 'read' ? JSON.stringify([a.path ?? a.file_path, a.view_range ?? null]) : kind === 'shell' ? str(a.command) || undefined : undefined,
    fullChars: m ? Math.round(Number(m[1]) * unit) : text.length, readsArchive: SPILL_FILE.test(JSON.stringify(input ?? '')),
  };
}

/** Handles .github/hooks payloads and the Claude-style ones Copilot CLI sends to .claude/settings.json hooks. */
export function parseHook(p: Obj): HookEvent {
  const base = { harness: 'copilot' as const, session: str(p.sessionId ?? p.session_id), cwd: str(p.cwd) || process.cwd(), transcript: str(p.transcriptPath) || undefined };
  if (base.transcript && !('trigger' in p)) return { ...base, type: 'meta' };
  const tool = str(p.toolName ?? p.tool_name), result = p.toolResult?.textResultForLlm ?? p.tool_result?.text_result_for_llm;
  // preCompact, from the shape in Copilot's own type file; no compaction was recorded.
  if (!tool && 'trigger' in p && base.session) return { ...base, transcript: undefined, type: 'compact' };
  if (!tool) return { type: 'ignore' };
  if (!base.session) throw new Error('hook payload has no session id');
  const failed = typeof result !== 'string';
  return { ...base, type: 'output', output: build(str(p.toolCallId ?? p.tool_use_id), tool, p.toolArgs ?? p.tool_input, failed ? str(p.error?.message ?? p.error) : result, failed) };
}

/** Reads ~/.copilot/session-state/<session>/events.jsonl. */
export function readTranscript(file: string): Transcript {
  const out: Transcript = { harness: 'copilot', session: path.basename(path.dirname(file)), events: [] }, args = new Map<string, unknown>(), names = new Map<string, string>();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    let e: Obj;
    try { e = JSON.parse(line); } catch { continue; }
    const d = isObj(e?.data) ? e.data : {};
    if (e?.type === 'session.usage_record' && isObj(d.usage)) {
      const u = d.usage, read = u.cacheReadTokens ?? 0, write = u.cacheWriteTokens ?? 0;
      // inputTokens is the whole prompt here, cached parts included.
      out.events.push({ type: 'call', agent: 'main', model: str(u.model), input: Math.max(0, (u.inputTokens ?? 0) - read - write), write5m: write, write1h: 0, read, output: u.outputTokens ?? 0 });
    } else if (e?.type === 'tool.execution_start') { args.set(d.toolCallId, d.arguments); names.set(d.toolCallId, str(d.toolName)); }
    else if (e?.type === 'tool.execution_complete') out.events.push({ type: 'output', agent: 'main', output: build(str(d.toolCallId), names.get(d.toolCallId) ?? '', args.get(d.toolCallId), str(d.result?.content ?? d.error?.message), d.success === false) });
    else if (e?.type === 'session.compaction_complete') out.events.push({ type: 'compact', agent: 'main' });
    else if (e?.type === 'user.message') out.events.push({ type: 'noise', agent: 'main' });
  }
  return out;
}
