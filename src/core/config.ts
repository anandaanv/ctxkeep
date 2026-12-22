import fs from 'node:fs';
import path from 'node:path';

export interface Config {
  shellLimit: number; shellHead: number; shellTail: number; shellErrors: number;
  mcpLimit: number; mcpKeep: number; minSaving: number; labelMin: number;
  errorPatterns: string[]; excludeTools: string[];
}
export const DEFAULTS: Config = {
  shellLimit: 2000, shellHead: 40, shellTail: 80, shellErrors: 40,
  mcpLimit: 4000, mcpKeep: 1000, minSaving: 300, labelMin: 500,
  errorPatterns: ['\\berror\\b', '\\bfail(ed|ure|ing)?\\b', '\\bexception\\b', 'traceback', '\\bpanic\\b', '\\bfatal\\b'],
  excludeTools: [],
};

const validPatterns = (v: unknown) => { try { return Array.isArray(v) && v.every((x) => typeof x === 'string' && new RegExp(x)); } catch { return false; } };

/** Reads ctxkeep.json. Unknown or wrongly typed values fall back to the defaults. */
export function loadConfig(root: string): Config {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(fs.readFileSync(path.join(root, 'ctxkeep.json'), 'utf8')); } catch { return DEFAULTS; }
  const out: Record<string, unknown> = { ...DEFAULTS };
  for (const [k, d] of Object.entries(DEFAULTS)) {
    const v = raw?.[k];
    if (k === 'errorPatterns' && !validPatterns(v)) continue;
    if (Array.isArray(d) ? Array.isArray(v) && v.every((x) => typeof x === 'string') : typeof v === 'number' && v >= 0) out[k] = v;
  }
  return out as unknown as Config;
}
