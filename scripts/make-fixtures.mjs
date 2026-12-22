// Turns recorded harness runs (bench/harness) into fixtures: fixed ids and paths, no machine or account details.
// usage: node scripts/make-fixtures.mjs <claude-run-dir> <copilot-run-dir> <copilot-run-dir using .claude hooks>
import fs from 'node:fs';
import path from 'node:path';
const [claude, copilot, compat] = process.argv.slice(2).map((d) => path.resolve(d));
const lines = (f) => fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
// Every run directory is replaced, since one run can mention another's paths.
const scrub = (v) => JSON.parse([claude, copilot, compat].reduce((s, run) => s
  .replaceAll(`${run}/proj`, '/work/proj').replaceAll(`${run}/home`, '/home/dev').replaceAll(run.replaceAll('/', '-').replace(/^-?/, '-') + '-proj', '-work-proj'), JSON.stringify(v))
  .replace(/copilot-[0-9a-f-]{36}/g, 'copilot-tmp')
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '00000000-0000-4000-8000-000000000000'));
const save = (dir, name, v) => { fs.mkdirSync(`fixtures/${dir}`, { recursive: true }); fs.writeFileSync(`fixtures/${dir}/${name}`, v); };
const each = (dir, run, tool, event) => lines(`${run}/payloads.jsonl`).forEach((p, i) => {
  const { _event, ...rest } = p, e = event(p);
  save(dir, `${String(i).padStart(2, '0')}-${e}${tool(p) ? `-${tool(p)}` : ''}.json`, JSON.stringify(scrub(rest), null, 1) + '\n');
});
each('claude-code', claude, (p) => p.tool_name, (p) => p.hook_event_name);
each('copilot', copilot, (p) => p.toolName, (p) => p._event);
each('copilot-claude-hooks', compat, (p) => p.tool_name, (p) => p.hook_event_name);

// Transcripts: keep only the records and fields the report reads. The rest holds prompts and machine details.
const ct = fs.globSync(`${claude}/home/.claude/projects/*/*.jsonl`)[0];
save('transcripts', 'claude-code.jsonl', lines(ct).flatMap((e) => {
  if (!e.message || !['user', 'assistant'].includes(e.type)) return [];
  const { model, id, role, content, usage } = e.message;
  return [JSON.stringify(scrub({ type: e.type, message: { model, id, role, content, usage }, toolUseResult: e.toolUseResult?.persistedOutputSize ? { persistedOutputSize: e.toolUseResult.persistedOutputSize } : undefined }))];
}).join('\n') + '\n');
const keep = new Set(['session.start', 'session.usage_record', 'tool.execution_start', 'tool.execution_complete', 'user.message']);
save('transcripts/copilot-session', 'events.jsonl', lines(fs.globSync(`${copilot}/home/.copilot/session-state/*/events.jsonl`)[0]).flatMap((e) => {
  if (!keep.has(e.type)) return [];
  const { toolCallId, toolName, arguments: a, success, result, error, usage, copilotVersion } = e.data;
  return [JSON.stringify(scrub({ type: e.type, data: { toolCallId, toolName, arguments: a, success, result, error, usage, copilotVersion } }))];
}).join('\n') + '\n');
