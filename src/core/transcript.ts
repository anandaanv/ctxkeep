import fs from 'node:fs';
import type { Harness, ToolOutput } from './types.ts';

/** `noise` marks content between two calls that is not a text tool result, so token calibration skips that gap. */
export type TranscriptEvent =
  | { type: 'call'; agent: string; model: string; input: number; write5m: number; write1h: number; read: number; output: number }
  | { type: 'output'; agent: string; output: ToolOutput }
  | { type: 'compact'; agent: string }
  | { type: 'noise'; agent: string };
export interface Transcript { harness: Harness; session: string; events: TranscriptEvent[] }

export const harnessOf = (file: string): Harness => {
  const fd = fs.openSync(file, 'r'), b = Buffer.alloc(4096);
  try { return b.toString('utf8', 0, fs.readSync(fd, b)).includes('"type":"session.start"') ? 'copilot' : 'claude-code'; } finally { fs.closeSync(fd); }
};
