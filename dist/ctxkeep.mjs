#!/usr/bin/env node
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/cli.ts
import fs7 from "node:fs";
import path6 from "node:path";
import { fileURLToPath } from "node:url";

// prices.json
var prices_default = {
  _source: "https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-22). USD per million tokens. A model id matches exactly or with a trailing -YYYYMMDD date. Haiku 5.5 is left out: its price depends on prompt length, so it reports tokens only.",
  "claude-fable-5-2": { input: 8, write5m: 10, write1h: 16, read: 0.2, output: 40 },
  "claude-fable-5-1": { input: 10, write5m: 12.5, write1h: 20, read: 0.25, output: 50 },
  "claude-opus-5-6": { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 },
  "claude-opus-5-5": { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 },
  "claude-sonnet-5-6": { input: 2, write5m: 2.5, write1h: 4, read: 0.1, output: 10 },
  "claude-sonnet-5-5": { input: 2, write5m: 2.5, write1h: 4, read: 0.1, output: 10 },
  "claude-haiku-4-5": { input: 1, write5m: 1.25, write1h: 2, read: 0.1, output: 5 },
  "claude-fable-5": { input: 10, write5m: 12.5, write1h: 20, read: 1, output: 50 },
  "claude-opus-5": { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  "claude-opus-4-8": { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  "claude-opus-4-7": { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  "claude-opus-4-6": { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  "claude-opus-4-5": { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  "claude-sonnet-5": { input: 2, write5m: 2.5, write1h: 4, read: 0.2, output: 10 },
  "claude-sonnet-4-6": { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 }
};

// src/adapters/claude-code.ts
var claude_code_exports = {};
__export(claude_code_exports, {
  parseHook: () => parseHook,
  readTranscript: () => readTranscript
});
import fs from "node:fs";
import path from "node:path";
var isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str = (v) => typeof v === "string" ? v : "";
var PREVIEW = 2e3;
var WRAPPER = 300;
var SPILL_DIR = /[\\/]tool-results[\\/]|[\\/]\.ctxkeep[\\/]s[\\/]/;
var SPILLED = /^(<persisted-output>|Error: result \([\d,]+ characters)/;
var spilledSize = (text) => Number(/^Error: result \(([\d,]+)/.exec(text)?.[1]?.replaceAll(",", "")) || 0;
var kindOf = (tool) => tool === "Bash" ? "shell" : tool === "Read" ? "read" : tool.startsWith("mcp__") ? "mcp" : "other";
var keyOf = (tool, input) => {
  if (!isObj(input)) return void 0;
  if (tool === "Read") return JSON.stringify([input.file_path, input.offset ?? null, input.limit ?? null]);
  if (tool === "Bash") return str(input.command) || void 0;
  return void 0;
};
var blocksText = (v) => typeof v === "string" ? v : Array.isArray(v) ? v.map((b) => isObj(b) && b.type === "text" ? str(b.text) : "").join("\n") : "";
var readsArchive = (input) => SPILL_DIR.test(JSON.stringify(input ?? ""));
function render(tool, r) {
  if (tool === "Bash" && isObj(r) && typeof r.stdout === "string") {
    const all = [r.stdout, str(r.stderr)].filter(Boolean).join("\n");
    if (r.persistedOutputPath) return { text: " ".repeat(Math.min(all.length, PREVIEW) + WRAPPER), spilled: true, full: Number(r.persistedOutputSize) || all.length, body: all };
    return { text: all };
  }
  if (tool === "Read" && isObj(r) && isObj(r.file) && typeof r.file.content === "string") {
    const start = Number(r.file.startLine) || 1;
    return { body: r.file.content, text: r.file.content.split("\n").map((l, i) => `${start + i}	${l}`).join("\n") };
  }
  if (tool.startsWith("mcp__")) {
    const text = typeof r === "string" || Array.isArray(r) ? blocksText(r) : isObj(r) ? JSON.stringify(r) : null;
    return text === null ? null : { text, spilled: SPILLED.test(text), full: spilledSize(text) || text.length };
  }
  if (tool === "Grep" && isObj(r) && typeof r.content === "string" && r.mode === "content") return { text: r.content };
  if ((tool === "Grep" || tool === "Glob") && isObj(r) && Array.isArray(r.filenames)) return { text: r.filenames.join("\n") };
  if (typeof r === "string") return { text: r };
  return null;
}
function replace(tool, r, text) {
  if (tool === "Bash") return isObj(r) && !r.persistedOutputPath && !r.isImage ? { ...r, stdout: text, stderr: "" } : null;
  if (tool === "Read") return isObj(r) && isObj(r.file) ? { ...r, file: { ...r.file, content: text } } : null;
  if (Array.isArray(r)) return r.every((b) => isObj(b) && b.type === "text") ? [{ type: "text", text }] : null;
  return text;
}
function parseHook(p) {
  const base = { harness: "claude-code", session: str(p.session_id), cwd: str(p.cwd) || process.cwd(), transcript: str(p.transcript_path) || void 0 };
  if (p.hook_event_name === "SessionStart") return { ...base, type: p.source === "compact" ? "compact" : "meta" };
  const failed = p.hook_event_name === "PostToolUseFailure";
  if (!failed && p.hook_event_name !== "PostToolUse") return { type: "ignore" };
  const tool = str(p.tool_name);
  if (!tool || !base.session) throw new Error("hook payload has no tool_name or session_id");
  const r = failed ? { text: str(p.error) } : render(tool, p.tool_response);
  const text = r?.text ?? "";
  return {
    ...base,
    type: "output",
    replace: failed ? void 0 : (t) => replace(tool, p.tool_response, t),
    output: {
      id: str(p.tool_use_id),
      agent: str(p.agent_id) || "main",
      tool,
      kind: kindOf(tool),
      text,
      body: r?.body,
      sized: r !== null,
      key: keyOf(tool, p.tool_input),
      failed,
      replaceable: !failed,
      spilled: r?.spilled ?? false,
      fullChars: r?.full ?? text.length,
      readsArchive: readsArchive(p.tool_input)
    }
  };
}
function readTranscript(file) {
  const out = { harness: "claude-code", session: path.basename(file, ".jsonl"), events: [] };
  const files = [[file, "main"]];
  const sub = path.join(file.replace(/\.jsonl$/, ""), "subagents");
  if (fs.existsSync(sub)) for (const f of fs.readdirSync(sub)) {
    const m = /^agent-(.+)\.jsonl$/.exec(f);
    if (m) files.push([path.join(sub, f), m[1]]);
  }
  for (const [f, agent] of files) {
    const uses = /* @__PURE__ */ new Map(), calls = /* @__PURE__ */ new Map();
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isObj(e)) continue;
      if (e.type === "system" && e.subtype === "compact_boundary") {
        out.events.push({ type: "compact", agent });
        continue;
      }
      const m = e.message;
      if (e.type === "assistant" && isObj(m)) {
        if (Array.isArray(m.content)) {
          for (const b of m.content) if (b?.type === "tool_use") uses.set(b.id, b);
        }
        const u = m.usage;
        if (!isObj(u) || m.model === "<synthetic>") continue;
        const seen = calls.get(m.id);
        if (seen) {
          seen.output = Math.max(seen.output, u.output_tokens ?? 0);
          continue;
        }
        const write2 = u.cache_creation_input_tokens ?? 0, write1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
        const call = { type: "call", agent, model: str(m.model), input: u.input_tokens ?? 0, write5m: write2 - write1h, write1h, read: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
        calls.set(m.id, call);
        out.events.push(call);
      } else if (e.type === "user" && isObj(m) && Array.isArray(m.content)) {
        for (const b of m.content) {
          if (b?.type !== "tool_result") {
            if (b?.type === "text") out.events.push({ type: "noise", agent });
            continue;
          }
          const use = uses.get(b.tool_use_id);
          if (!use) continue;
          if (Array.isArray(b.content) && b.content.some((x) => x?.type !== "text")) out.events.push({ type: "noise", agent });
          const text = blocksText(b.content), tool = str(use.name), spilled = SPILLED.test(text), failed = b.is_error === true;
          const output = {
            id: b.tool_use_id,
            agent,
            tool,
            kind: kindOf(tool),
            text,
            sized: true,
            key: keyOf(tool, use.input),
            failed,
            replaceable: !failed,
            spilled,
            body: tool === "Read" ? text.replace(/\n*<system-reminder>[\s\S]*$/, "").replace(/^ *\d+\t/gm, "") : void 0,
            fullChars: spilled && (Number(e.toolUseResult?.persistedOutputSize) || spilledSize(text)) || text.length,
            readsArchive: readsArchive(use.input)
          };
          out.events.push({ type: "output", agent, output });
        }
      } else if (e.type === "user" && isObj(m)) out.events.push({ type: "noise", agent });
    }
  }
  return out;
}

// src/adapters/copilot.ts
var copilot_exports = {};
__export(copilot_exports, {
  parseHook: () => parseHook2,
  readTranscript: () => readTranscript2
});
import fs2 from "node:fs";
import path2 from "node:path";
var isObj2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str2 = (v) => typeof v === "string" ? v : "";
var SPILLED2 = /^Output too large to read at once \(([\d.]+) (B|KB|MB)\)/;
var SPILL_FILE = /copilot-tool-output|[\\/]\.ctxkeep[\\/]s[\\/]/;
var BUILTIN = /* @__PURE__ */ new Set([
  "bash",
  "read_bash",
  "stop_bash",
  "list_bash",
  "powershell",
  "view",
  "read",
  "create",
  "write",
  "edit",
  "skill",
  "sql",
  "grep",
  "glob",
  "task",
  "session_store_sql",
  "read_agent",
  "list_agents",
  "write_agent",
  "fetch_copilot_cli_documentation",
  "run_dynamic_workflow",
  "dynamic_workflows_manage"
]);
function kindOf2(tool) {
  const t = tool.toLowerCase();
  if (t === "bash" || t === "powershell") return "shell";
  if (t === "view" || t === "read") return "read";
  return !BUILTIN.has(t) && t.includes("-") ? "mcp" : "other";
}
function build(id, tool, input, text, failed) {
  const kind = kindOf2(tool), a = isObj2(input) ? input : {}, m = SPILLED2.exec(text);
  const unit = { B: 1, KB: 1024, MB: 1024 ** 2 }[m?.[2]] ?? 0;
  return {
    id,
    agent: "main",
    tool,
    kind,
    text,
    body: kind === "read" ? text : void 0,
    sized: true,
    failed,
    replaceable: !failed,
    spilled: m !== null,
    key: kind === "read" ? JSON.stringify([a.path ?? a.file_path, a.view_range ?? null]) : kind === "shell" ? str2(a.command) || void 0 : void 0,
    fullChars: m ? Math.round(Number(m[1]) * unit) : text.length,
    readsArchive: SPILL_FILE.test(JSON.stringify(input ?? ""))
  };
}
function parseHook2(p) {
  const base = { harness: "copilot", session: str2(p.sessionId ?? p.session_id), cwd: str2(p.cwd) || process.cwd(), transcript: str2(p.transcriptPath) || void 0 };
  if (base.transcript && !("trigger" in p)) return { ...base, type: "meta" };
  const tool = str2(p.toolName ?? p.tool_name), result = p.toolResult?.textResultForLlm ?? p.tool_result?.text_result_for_llm;
  if (!tool && "trigger" in p && base.session) return { ...base, transcript: void 0, type: "compact" };
  if (!tool) return { type: "ignore" };
  if (!base.session) throw new Error("hook payload has no session id");
  const failed = typeof result !== "string";
  return { ...base, type: "output", output: build(str2(p.toolCallId ?? p.tool_use_id), tool, p.toolArgs ?? p.tool_input, failed ? str2(p.error?.message ?? p.error) : result, failed) };
}
function readTranscript2(file) {
  const out = { harness: "copilot", session: path2.basename(path2.dirname(file)), events: [] }, args = /* @__PURE__ */ new Map(), names = /* @__PURE__ */ new Map();
  for (const line of fs2.readFileSync(file, "utf8").split("\n")) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const d = isObj2(e?.data) ? e.data : {};
    if (e?.type === "session.usage_record" && isObj2(d.usage)) {
      const u = d.usage, read = u.cacheReadTokens ?? 0, write2 = u.cacheWriteTokens ?? 0;
      out.events.push({ type: "call", agent: "main", model: str2(u.model), input: Math.max(0, (u.inputTokens ?? 0) - read - write2), write5m: write2, write1h: 0, read, output: u.outputTokens ?? 0 });
    } else if (e?.type === "tool.execution_start") {
      args.set(d.toolCallId, d.arguments);
      names.set(d.toolCallId, str2(d.toolName));
    } else if (e?.type === "tool.execution_complete") out.events.push({ type: "output", agent: "main", output: build(str2(d.toolCallId), names.get(d.toolCallId) ?? "", args.get(d.toolCallId), str2(d.result?.content ?? d.error?.message), d.success === false) });
    else if (e?.type === "session.compaction_complete") out.events.push({ type: "compact", agent: "main" });
    else if (e?.type === "user.message") out.events.push({ type: "noise", agent: "main" });
  }
  return out;
}

// src/core/config.ts
import fs3 from "node:fs";
import path3 from "node:path";
var DEFAULTS = {
  shellLimit: 2e3,
  shellHead: 40,
  shellTail: 80,
  shellErrors: 40,
  mcpLimit: 4e3,
  mcpKeep: 1e3,
  minSaving: 300,
  labelMin: 500,
  errorPatterns: ["\\berror\\b", "\\bfail(ed|ure|ing)?\\b", "\\bexception\\b", "traceback", "\\bpanic\\b", "\\bfatal\\b"],
  excludeTools: []
};
var validPatterns = (v) => {
  try {
    return Array.isArray(v) && v.every((x) => typeof x === "string" && new RegExp(x));
  } catch {
    return false;
  }
};
function loadConfig(root) {
  let raw;
  try {
    raw = JSON.parse(fs3.readFileSync(path3.join(root, "ctxkeep.json"), "utf8"));
  } catch {
    return DEFAULTS;
  }
  const out = { ...DEFAULTS };
  for (const [k, d] of Object.entries(DEFAULTS)) {
    const v = raw?.[k];
    if (k === "errorPatterns" && !validPatterns(v)) continue;
    if (Array.isArray(d) ? Array.isArray(v) && v.every((x) => typeof x === "string") : typeof v === "number" && v >= 0) out[k] = v;
  }
  return out;
}

// src/core/init.ts
import fs4 from "node:fs";
import os from "node:os";
import path4 from "node:path";
var EVENTS = ["PostToolUse", "PostToolUseFailure", "SessionStart"];
var mine = (h) => typeof h?.command === "string" && /ctxkeep\.mjs"? hook/.test(h.command);
function readJson(file) {
  if (!fs4.existsSync(file)) return {};
  const v = JSON.parse(fs4.readFileSync(file, "utf8"));
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error(`${file} is not a JSON object`);
  return v;
}
function write(file, text) {
  fs4.mkdirSync(path4.dirname(file), { recursive: true });
  fs4.writeFileSync(`${file}.tmp`, text);
  fs4.renameSync(`${file}.tmp`, file);
}
function mergeSettings(s, command) {
  const hooks = { ...s.hooks };
  for (const e of EVENTS) {
    const kept = (hooks[e] ?? []).map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !mine(h)) })).filter((g) => g.hooks.length);
    hooks[e] = [...kept, { hooks: [{ type: "command", command, timeout: 5 }] }];
  }
  return { ...s, hooks };
}
function init(self, scope, root, on = false) {
  const base = path4.join(scope === "user" ? os.homedir() : root, ".claude");
  const tool = path4.join(base, "ctxkeep", "ctxkeep.mjs"), settings = path4.join(base, "settings.json"), done = [tool, settings];
  const merged = mergeSettings(readJson(settings), (scope === "user" ? `node "${tool}" hook` : 'node "$CLAUDE_PROJECT_DIR"/.claude/ctxkeep/ctxkeep.mjs hook') + (on ? " --on" : ""));
  if (path4.resolve(self) !== path4.resolve(tool)) write(tool, fs4.readFileSync(self, "utf8"));
  write(settings, JSON.stringify(merged, null, 2) + "\n");
  if (scope === "repo") {
    const h = [{ type: "command", bash: "node .claude/ctxkeep/ctxkeep.mjs hook", timeoutSec: 5 }], file = path4.join(root, ".github", "hooks", "ctxkeep.json");
    write(file, JSON.stringify({ version: 1, hooks: { postToolUse: h, postToolUseFailure: h, preCompact: h, agentStop: h } }, null, 2) + "\n");
    done.push(file);
  }
  return done;
}

// src/core/rules.ts
import { createHash } from "node:crypto";
var estTokens = (chars) => Math.ceil(chars / 4);
var sha = (s) => createHash("sha256").update(s).digest("hex");
var SAMPLE = ".ctxkeep/s/00000000/T000.txt";
function printsFiles(command) {
  const parts = command.split(/\s*(?:&&|\|\||[;|\n])\s*/).filter((p) => p && !/^(cd|echo|printf|true|#)\b|^#/.test(p));
  return parts.length > 0 && /[\w./-]/.test(parts[0].split(/\s+/).slice(1).join("")) && parts.every((p) => /^(cat|head|tail|nl|bat)\b|^sed\s+(-\w*n\w*)\b/.test(p)) && !/>\s*[^&\s]|<</.test(command.replace(/2>\s*(&1|\/dev\/null)/g, ""));
}
var notice = (label, file, hidden, total) => `[ctxkeep ${label}] ${hidden} of ${total} lines hidden. Full output: ${file}
Search or read that file by line range if you need more. Do not rerun the command.`;
function trimShell(text, c, label, file) {
  const lines = text.split("\n");
  if (lines.length <= c.shellHead + c.shellTail) return null;
  const re = new RegExp(c.errorPatterns.join("|") || "(?!)", "i");
  const middle = lines.slice(c.shellHead, lines.length - c.shellTail);
  const errors = middle.filter((l) => re.test(l)).slice(0, c.shellErrors);
  const body = [...lines.slice(0, c.shellHead), ...errors, ...lines.slice(lines.length - c.shellTail)].join("\n");
  return { body, notice: notice(label, file, middle.length - errors.length, lines.length) };
}
function repeatOf(o, hash, history) {
  if (o.kind !== "read" || !o.key || !o.body) return false;
  const key = sha(o.key);
  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i];
    if (e.type === "compact") return false;
    if (e.type === "output" && e.agent === o.agent && e.key === key && e.rule !== "repeat-read") return e.hash === hash && !e.failed && !e.spilled;
  }
  return false;
}
function decide(o, c, history, hash, label = "T000", file = SAMPLE) {
  const original = estTokens(o.text.length);
  const pass = (rule2) => ({ rule: rule2, original, sent: original, notice: 0 });
  if (!o.sized) return pass("pass-unsized");
  if (c.excludeTools.includes(o.tool)) return pass("pass-excluded");
  if (o.readsArchive) return pass("pass-archive");
  if (o.spilled) return pass("pass-harness-shortened");
  let rule = "", body = "", note = "";
  if (o.kind === "read" && repeatOf(o, hash, history)) {
    rule = "repeat-read";
    note = "[ctxkeep] Unchanged since your last read; the same lines are above in this conversation.";
  } else if (o.kind === "shell" && original > c.shellLimit) {
    const t = trimShell(o.text, c, label, file);
    if (!t) return pass("pass-long-lines");
    rule = "shell";
    body = t.body;
    note = t.notice;
  } else if (o.kind === "mcp" && original > c.mcpLimit) {
    rule = "mcp";
    body = o.text.slice(0, c.mcpKeep * 4);
    note = `[ctxkeep ${label}] Only the first ${body.length} of ${o.text.length} characters are shown. Full output: ${file}
Search or read that file if you need more.`;
  } else return pass("pass");
  const n = estTokens(note.length), sent = estTokens(body.length) + n;
  if (original - sent < c.minSaving) return pass("pass-small-saving");
  if (!o.replaceable) return pass(`blocked-failed-${rule}`);
  return { rule, original, sent, notice: n, text: body ? `${body}
${note}` : note };
}

// src/core/store.ts
import fs5 from "node:fs";
import os2 from "node:os";
import path5 from "node:path";
var WEEK = 7 * 24 * 3600 * 1e3;
function findRoot(cwd) {
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  for (let d = path5.resolve(cwd); ; d = path5.dirname(d)) {
    if (fs5.existsSync(path5.join(d, ".git"))) return d;
    if (d === path5.dirname(d)) return path5.resolve(cwd);
  }
}
var storeDir = (root) => process.env.CTXKEEP_DIR ?? path5.join(root, ".ctxkeep");
var safe = (s) => s.replace(/[^\w.-]/g, "_").replace(/^\.+/, "_").slice(0, 100) || "unknown";
function ensureStore(store) {
  const f = path5.join(store, ".gitignore");
  if (fs5.statSync(f, { throwIfNoEntry: false })?.size) return;
  fs5.mkdirSync(store, { recursive: true, mode: 448 });
  fs5.writeFileSync(f, "*\n");
}
function ensure(store, session) {
  ensureStore(store);
  const dir = path5.join(store, "s", safe(session));
  fs5.mkdirSync(path5.join(dir, "claims"), { recursive: true, mode: 448 });
  return dir;
}
function claim(file) {
  try {
    fs5.closeSync(fs5.openSync(file, "wx", 384));
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}
function nextLabel(dir) {
  const claims = path5.join(dir, "claims");
  for (let n = fs5.readdirSync(claims).filter((f) => /^T\d+$/.test(f)).length + 1; ; n++) if (claim(path5.join(claims, `T${n}`))) return `T${n}`;
}
function readLog(dir) {
  let raw = "";
  try {
    raw = fs5.readFileSync(path5.join(dir, "log.jsonl"), "utf8");
  } catch {
    return [];
  }
  return raw.split("\n").flatMap((l) => {
    try {
      return l ? [JSON.parse(l)] : [];
    } catch {
      return [];
    }
  });
}
var append = (dir, e) => fs5.appendFileSync(path5.join(dir, "log.jsonl"), "\n" + JSON.stringify(e) + "\n", { mode: 384 });
function toEntry(ev, c, history, label, ms, t = (/* @__PURE__ */ new Date()).toISOString(), trim) {
  const o = ev.output, hash = sha(o.body ?? o.text), long = estTokens(o.text.length) > c.labelMin, name = long ? label() : null;
  const done = trim?.(name ?? "T0", (file) => decide(o, c, history, hash, name ?? "T0", file)) ?? null;
  const { text: _text, ...d } = done ?? decide(o, c, history, hash);
  return {
    v: 1,
    type: "output",
    t,
    session: ev.session,
    harness: ev.harness,
    agent: o.agent,
    label: name,
    tool: o.tool,
    kind: o.kind,
    ...d,
    full: estTokens(o.fullChars),
    sized: o.sized,
    hash,
    key: o.key ? sha(o.key) : null,
    failed: o.failed,
    spilled: o.spilled,
    readsArchive: o.readsArchive,
    printsFiles: o.kind === "shell" && printsFiles(o.key ?? ""),
    id: o.id,
    ms: Math.round(ms * 10) / 10,
    ...done ? { on: true } : {}
  };
}
function record(ev, c, on = false) {
  if (ev.type === "ignore") return;
  const store = storeDir(findRoot(ev.cwd)), dir = ensure(store, ev.session);
  if (ev.type !== "output") {
    append(dir, { v: 1, type: ev.type, t: (/* @__PURE__ */ new Date()).toISOString(), session: ev.session, harness: ev.harness, transcript: ev.transcript });
    if (ev.type === "meta") prune(store, dir);
    return;
  }
  const mine2 = ev.output.id && path5.join(dir, "claims", `id-${sha(ev.output.id).slice(0, 32)}`);
  if (mine2 && !claim(mine2)) return;
  try {
    return recordOutput(ev, c, dir, on);
  } catch (e) {
    if (mine2) fs5.rmSync(mine2, { force: true });
    throw e;
  }
}
function recordOutput(ev, c, dir, on) {
  const history = readLog(dir);
  if (ev.transcript && !history.some((e) => e.type !== "output" && e.transcript === ev.transcript))
    append(dir, { v: 1, type: "meta", t: (/* @__PURE__ */ new Date()).toISOString(), session: ev.session, harness: ev.harness, transcript: ev.transcript });
  let replacement;
  const trim = !on || !ev.replace ? void 0 : (label, d) => {
    const file = path5.join(dir, `${label}.txt`), x = d(file), r = x.text === void 0 ? null : ev.replace(x.text);
    if (r === null || r === void 0) return null;
    if (x.rule !== "repeat-read") {
      fs5.writeFileSync(`${file}.tmp`, ev.output.text, { mode: 384 });
      fs5.renameSync(`${file}.tmp`, file);
    }
    replacement = r;
    return x;
  };
  append(dir, toEntry(ev, c, history, () => nextLabel(dir), performance.now(), void 0, trim));
  return replacement;
}
function sessions(store) {
  try {
    return fs5.readdirSync(path5.join(store, "s")).map((d) => path5.join(store, "s", d)).filter((d) => fs5.existsSync(path5.join(d, "log.jsonl"))).sort((a, b) => fs5.statSync(path5.join(a, "log.jsonl")).mtimeMs - fs5.statSync(path5.join(b, "log.jsonl")).mtimeMs);
  } catch {
    return [];
  }
}
function prune(store, current) {
  for (const d of sessions(store)) if (d !== current && Date.now() - fs5.statSync(path5.join(d, "log.jsonl")).mtimeMs > WEEK) fs5.rmSync(d, { recursive: true, force: true });
}
function logError(cwd, e) {
  const line = `${(/* @__PURE__ */ new Date()).toISOString()} ${String(e?.stack ?? e).slice(0, 2e3)}
`;
  for (const dir of [() => storeDir(findRoot(cwd)), () => os2.tmpdir()]) {
    try {
      const d = dir();
      if (d !== os2.tmpdir()) ensureStore(d);
      fs5.appendFileSync(path5.join(d, d === os2.tmpdir() ? "ctxkeep-errors.log" : "errors.log"), line, { mode: 384 });
      return;
    } catch {
    }
  }
}

// src/core/report.ts
var LABEL_COST = estTokens("[ctxkeep T000]".length);
var GATE = 10;
function priceOf(prices, model) {
  const p = prices[model] ?? prices[model.replace(/-\d{8}$/, "")];
  return p && typeof p === "object" ? p : null;
}
function replay(t, c) {
  const out = [], history = /* @__PURE__ */ new Map();
  let n = 0;
  for (const e of t.events) {
    const h = history.get(e.agent) ?? history.set(e.agent, []).get(e.agent);
    if (e.type === "compact") {
      const m = { v: 1, type: "compact", t: "", session: t.session, harness: t.harness };
      h.push(m);
      out.push(m);
    }
    if (e.type === "output") {
      const x = toEntry({ type: "output", harness: t.harness, session: t.session, cwd: "", output: e.output }, c, h, () => `T${++n}`, 0, "");
      h.push(x);
      out.push(x);
    }
  }
  return out;
}
var empty = () => ({
  sessions: 0,
  withTranscript: 0,
  outputs: 0,
  trimmed: 0,
  unsized: 0,
  transcriptOutputs: 0,
  matched: 0,
  original: 0,
  gross: {},
  notices: 0,
  labels: 0,
  harnessShortened: 0,
  blockedFailed: 0,
  savedUsd: 0,
  actualUsd: 0,
  unpriced: [],
  savedPriced: true,
  calls: 0,
  usage: { input: 0, write5m: 0, write1h: 0, read: 0, output: 0 },
  replaced: 0,
  rerun: 0,
  shellTrims: 0,
  fileReadGross: 0,
  fileReadUsd: 0,
  readBack: 0,
  calChars: 0,
  calTokens: 0,
  ms: []
});
var TRIMS = /* @__PURE__ */ new Set(["repeat-read", "shell", "mcp"]);
function add(T, entries, t, prices, logged) {
  T.sessions++;
  const after = /* @__PURE__ */ new Map(), chars = /* @__PURE__ */ new Map();
  if (t) {
    T.withTranscript++;
    const open = /* @__PURE__ */ new Map(), prev = /* @__PURE__ */ new Map(), gap = /* @__PURE__ */ new Map();
    for (const e of t.events) {
      const o = open.get(e.agent) ?? open.set(e.agent, []).get(e.agent);
      if (e.type === "compact") {
        open.set(e.agent, []);
        prev.delete(e.agent);
      } else if (e.type === "noise") gap.set(e.agent, NaN);
      else if (e.type === "output") {
        T.transcriptOutputs++;
        const calls = [];
        o.push({ id: e.output.id, calls });
        after.set(e.output.id, calls);
        chars.set(e.output.id, e.output.text.length);
        gap.set(e.agent, (gap.get(e.agent) ?? 0) + e.output.text.length);
      } else {
        for (const x of o) x.calls.push(e);
        T.calls++;
        for (const k of ["input", "write5m", "write1h", "read", "output"]) T.usage[k] += e[k];
        const p = priceOf(prices, e.model);
        if (p) T.actualUsd += (e.input * p.input + e.write5m * p.write5m + e.write1h * p.write1h + e.read * p.read + e.output * p.output) / 1e6;
        else if (!T.unpriced.includes(e.model)) T.unpriced.push(e.model);
        const ctx = (c) => c.input + c.write5m + c.write1h + c.read, q = prev.get(e.agent), g = gap.get(e.agent) ?? 0;
        if (q && g >= 2e3) {
          const d = ctx(e) - ctx(q) - q.output;
          if (d > 0) {
            T.calChars += g;
            T.calTokens += d;
          }
        }
        prev.set(e.agent, e);
        gap.set(e.agent, 0);
      }
    }
  }
  const outs = entries.filter((e) => e.type === "output"), pending = /* @__PURE__ */ new Map();
  for (const e of outs) {
    T.outputs++;
    if (logged) T.ms.push(e.ms);
    const real = chars.get(e.id), trims = TRIMS.has(e.rule);
    if (real !== void 0) T.matched++;
    const original = real !== void 0 && !e.on ? estTokens(real) : e.original;
    if (real === void 0 && !e.sized) T.unsized++;
    T.original += original;
    if (e.spilled) T.harnessShortened += Math.max(0, e.full - original);
    if (e.rule.startsWith("blocked-failed")) T.blockedFailed += original;
    if (e.readsArchive) T.readBack++;
    if (e.on) T.replaced++;
    if (e.key) {
      const k = `${e.agent}:${e.key}`, waiting = pending.get(k) ?? 0;
      if (e.kind === "shell" && waiting) {
        T.rerun++;
        pending.set(k, waiting - 1);
      }
      if (trims && e.kind === "shell") pending.set(k, (pending.get(k) ?? 0) + 1);
    }
    let net = 0;
    if (trims) {
      const g = original - (e.sent - e.notice);
      T.trimmed++;
      T.gross[e.rule] = (T.gross[e.rule] ?? 0) + g;
      T.notices += e.notice;
      net = g - e.notice;
      if (e.kind === "shell") T.shellTrims++;
      if (e.printsFiles) T.fileReadGross += g;
    } else if (e.label) {
      T.labels += LABEL_COST;
      net = -LABEL_COST;
    }
    after.get(e.id)?.forEach((c, i) => {
      const p = priceOf(prices, c.model);
      if (!p) {
        T.savedPriced = false;
        return;
      }
      const usd = net * (i ? p.read : c.write1h > c.write5m ? p.write1h : c.write5m ? p.write5m : p.input) / 1e6;
      T.savedUsd += usd;
      if (trims && e.printsFiles) T.fileReadUsd += usd;
    });
  }
}
var sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
var r2 = (n, d = 4) => Number(n.toFixed(d));
function summarise(T) {
  const gross = sum(T.gross), overhead = T.notices + T.labels, has = T.withTranscript > 0;
  const cost = has && T.savedPriced ? r2(T.savedUsd) : null, actual = has && !T.unpriced.length ? r2(T.actualUsd) : null;
  const pct = cost !== null && actual ? r2(T.savedUsd / T.actualUsd * 100, 2) : null, cpt = T.calTokens ? r2(T.calChars / T.calTokens, 2) : null;
  const ms = [...T.ms].sort((a, b) => a - b), est = (value, note) => ({ value, basis: "estimated", note });
  const real = (value) => has ? { value, basis: "real" } : { value: null, basis: "not measurable", note: "no transcript" };
  const none = (note) => ({ value: null, basis: "not measurable", note });
  return {
    sessions: T.sessions,
    sessionsWithTranscript: T.withTranscript,
    toolOutputs: T.outputs,
    wouldTrim: T.trimmed,
    reallyTrimmed: T.replaced,
    unsizedOutputs: T.unsized,
    hookCoverage: T.ms.length && has ? { value: T.transcriptOutputs ? r2(T.matched / T.transcriptOutputs * 100, 1) : null, basis: "real" } : none("needs hook log and transcript"),
    toolOutputTokens: est(T.original, "characters / 4"),
    grossTokensRemoved: est(gross),
    grossByRule: Object.fromEntries(Object.entries(T.gross).map(([k, v]) => [k, est(v)])),
    overheadTokens: est(overhead, `notices ${T.notices}, labels ${T.labels}; keep blocks, restored lines and re-fetches do not exist in observe mode`),
    netTokensSaved: est(gross - overhead),
    netCostSavedUsd: est(cost, "estimated tokens x real later calls x list price"),
    netCostSavedPercent: est(pct, "of actual cost below; assumes trimming causes no extra calls"),
    netCostSavedPercentCalibrated: est(pct !== null && cpt ? r2(pct * 4 / cpt, 2) : null, "same, using measured characters per token instead of 4"),
    fileReadsThroughShell: {
      grossTokens: est(T.fileReadGross, "part of the shell rule: cat, sed -n, head or tail of a file, which the model may need in full"),
      netCostSavedPercentWithout: est(pct === null ? null : r2((T.savedUsd - T.fileReadUsd) / T.actualUsd * 100, 2), "net cost saved if those pass untouched")
    },
    gate: pct === null ? "unknown" : pct >= GATE ? `pass (>= ${GATE}%)` : `below ${GATE}%`,
    actualUsage: { apiCalls: real(T.calls), input: real(T.usage.input), cacheWrite5m: real(T.usage.write5m), cacheWrite1h: real(T.usage.write1h), cacheRead: real(T.usage.read), output: real(T.usage.output) },
    actualCostUsd: { ...real(actual), note: T.unpriced.length ? `no price for ${T.unpriced.join(", ")}` : "real tokens x list price" },
    charsPerToken: { ...real(cpt), note: "tool-result characters / real prompt growth" },
    refetchRate: T.replaced ? est(r2((T.readBack + T.rerun) / T.replaced * 100, 1), "reads of saved outputs plus exact reruns, per trimmed output, %") : none("nothing is hidden in observe mode"),
    rerunRateProxy: est(T.shellTrims ? r2(T.rerun / T.shellTrims * 100, 1) : null, "would-trim shell outputs whose exact command ran again, %"),
    archiveReadBacks: { value: T.readBack, basis: "real", note: "reads of files where the harness itself saved long output" },
    keptLineUse: none("no kept lines before M3"),
    harnessAlreadyRemoved: est(T.harnessShortened, "tokens the harness moved to disk by itself; not counted as savings"),
    failedOutputTokensLocked: est(T.blockedFailed, "over the limit, but the harness does not let a hook replace a failed call"),
    hookMs: ms.length ? { median: { value: ms[ms.length >> 1], basis: "real" }, max: { value: ms.at(-1), basis: "real" } } : null
  };
}
function format(s) {
  const n = (x, pre = "", post = "") => `${x.value === null ? "n/a" : pre + x.value.toLocaleString("en-US", { maximumFractionDigits: 4 }) + post}  [${x.basis}]${x.note ? `  ${x.note}` : ""}`;
  const rows = [
    ["Sessions", `${s.sessions} (${s.sessionsWithTranscript} with a transcript)`],
    ["Tool outputs", `${s.toolOutputs}, of which ${s.wouldTrim} would be trimmed and ${s.reallyTrimmed} were${s.unsizedOutputs ? `, ${s.unsizedOutputs} of unknown size` : ""}`],
    ["Hook coverage", n(s.hookCoverage, "", "%")],
    ["Tool output tokens", n(s.toolOutputTokens)],
    ["Gross tokens removed", n(s.grossTokensRemoved)],
    ...Object.entries(s.grossByRule).map(([k, v]) => [`  by ${k}`, n(v)]),
    ["  of it, files via shell", n(s.fileReadsThroughShell.grossTokens)],
    ["Overhead", n(s.overheadTokens)],
    ["Net tokens saved", n(s.netTokensSaved)],
    ["Net cost saved", n(s.netCostSavedUsd, "$")],
    ["  share of actual cost", n(s.netCostSavedPercent, "", "%")],
    ["  same, calibrated", n(s.netCostSavedPercentCalibrated, "", "%")],
    ["  without those files", n(s.fileReadsThroughShell.netCostSavedPercentWithout, "", "%")],
    ["  M0 gate", s.gate],
    ["Actual API calls", n(s.actualUsage.apiCalls)],
    ["  input", n(s.actualUsage.input)],
    ["  cache write, 5 min", n(s.actualUsage.cacheWrite5m)],
    ["  cache write, 1 hour", n(s.actualUsage.cacheWrite1h)],
    ["  cache read", n(s.actualUsage.cacheRead)],
    ["  output", n(s.actualUsage.output)],
    ["Actual cost", n(s.actualCostUsd, "$")],
    ["Characters per token", n(s.charsPerToken)],
    ["Re-fetch rate", n(s.refetchRate)],
    ["  rerun proxy", n(s.rerunRateProxy, "", "%")],
    ["  read-backs", n(s.archiveReadBacks)],
    ["Kept-line use", n(s.keptLineUse)],
    ["Harness already removed", n(s.harnessAlreadyRemoved)],
    ["Failed output, locked", n(s.failedOutputTokensLocked)],
    ...s.hookMs ? [["Hook time, median", n(s.hookMs.median, "", " ms")], ["Hook time, max", n(s.hookMs.max, "", " ms")]] : []
  ];
  const w = Math.max(...rows.map(([k]) => k.length));
  return rows.map(([k, v]) => `${k.padEnd(w)}  ${v}`).join("\n");
}

// src/core/transcript.ts
import fs6 from "node:fs";
var harnessOf = (file) => {
  const fd = fs6.openSync(file, "r"), b = Buffer.alloc(4096);
  try {
    return b.toString("utf8", 0, fs6.readSync(fd, b)).includes('"type":"session.start"') ? "copilot" : "claude-code";
  } finally {
    fs6.closeSync(fd);
  }
};

// src/cli.ts
var USAGE = `usage: ctxkeep <command>
  hook                     read one hook payload on stdin and log it (observe mode; prints nothing)
  report [--all] [--json]  savings for the latest session, or for every logged session
  replay <file...> [--json]  the same report for existing transcripts, no hook needed
  init [--user] [--on]     install into this repository, or for every repository of this user;
                           --on really trims (experimental, Claude Code only), otherwise it only measures
  purge                    delete .ctxkeep/s and errors.log
options: --dir <path> project to use, --prices <file> price list to use`;
function hook(on) {
  process.exitCode = 0;
  if (process.env.CTXKEEP === "off") return;
  let cwd = "/";
  try {
    cwd = process.cwd();
  } catch {
  }
  setTimeout(() => {
    logError(cwd, new Error("hook hit its 2-second limit"));
    process.exit(0);
  }, 2e3);
  process.stdin.on("error", () => process.exit(0));
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("end", () => {
    try {
      const p = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (typeof p !== "object" || p === null) throw new Error("hook payload is not an object");
      if (typeof p.cwd === "string") cwd = p.cwd;
      const isCopilot = "sessionId" in p || "tool_result" in p;
      const updatedToolOutput = record((isCopilot ? copilot_exports : claude_code_exports).parseHook(p), loadConfig(findRoot(cwd)), on && process.env.CTXKEEP !== "observe");
      if (updatedToolOutput !== void 0) fs7.writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput } }));
    } catch (e) {
      logError(cwd, e);
    }
    process.exit(0);
  });
}
var load = (file) => (harnessOf(file) === "copilot" ? copilot_exports : claude_code_exports).readTranscript(file);
function main(argv) {
  const opt = (n) => {
    const i = argv.indexOf(n);
    return i < 0 ? void 0 : argv.splice(i, 2)[1];
  };
  const flag = (n) => {
    const i = argv.indexOf(n);
    return i >= 0 && !!argv.splice(i, 1);
  };
  const cmd = argv.shift();
  if (cmd === "hook") return hook(flag("--on"));
  const root = opt("--dir") ?? findRoot(process.cwd()), pf = opt("--prices"), prices = pf ? JSON.parse(fs7.readFileSync(pf, "utf8")) : prices_default;
  const json = flag("--json"), T = empty(), show = () => {
    const s = summarise(T);
    console.log(json ? JSON.stringify(s, null, 2) : format(s));
  };
  if (cmd === "report") {
    const all = sessions(storeDir(root)), use = flag("--all") ? all : all.slice(-1);
    if (!use.length) throw new Error(`no logged sessions in ${storeDir(root)}`);
    for (const dir of use) {
      const log = readLog(dir), file = log.findLast((e) => e.type !== "output" && e.transcript);
      const t = file && file.type !== "output" && fs7.existsSync(file.transcript) ? load(file.transcript) : null;
      add(T, log, t, prices, true);
    }
    show();
  } else if (cmd === "replay" && argv.some((a) => a !== "--json")) {
    for (const f of argv) {
      const t = load(f);
      add(T, replay(t, fs7.existsSync(path6.join(root, "ctxkeep.json")) ? loadConfig(root) : DEFAULTS), t, prices, false);
    }
    show();
  } else if (cmd === "init") console.log(init(fileURLToPath(import.meta.url), flag("--user") ? "user" : "repo", root, flag("--on")).map((f) => `wrote ${f}`).join("\n"));
  else if (cmd === "purge") for (const f of ["s", "errors.log"]) fs7.rmSync(path6.join(storeDir(root), f), { recursive: true, force: true });
  else {
    console.log(USAGE);
    if (cmd && !/^(--help|-h|help)$/.test(cmd)) process.exitCode = 1;
  }
}
try {
  main(process.argv.slice(2));
} catch (e) {
  if (process.argv[2] === "hook") process.exit(0);
  console.error(`ctxkeep: ${e.message}`);
  process.exitCode = 1;
}
