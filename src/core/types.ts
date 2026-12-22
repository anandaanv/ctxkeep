export type Kind = 'read' | 'shell' | 'mcp' | 'other';
export type Harness = 'claude-code' | 'copilot';

/** One tool output, normalised by an adapter. `text` is what the model receives today. */
export interface ToolOutput {
  id: string;
  agent: string;
  tool: string;
  kind: Kind;
  text: string;
  /** False when the adapter cannot tell what text the harness will send; the report then needs the transcript. */
  sized: boolean;
  /** Read: path and range. Shell: the command. Used for repeat and rerun detection. */
  key?: string;
  /** Read content without line-number prefixes. */
  body?: string;
  failed: boolean;
  /** Whether the harness lets a hook replace this output. */
  replaceable: boolean;
  /** The harness already moved the full output to a file and sends only a preview. */
  spilled: boolean;
  /** Characters the tool produced before the harness shortened it. */
  fullChars: number;
  /** The call reads back a file holding an output that was shortened earlier. */
  readsArchive: boolean;
}

export type HookEvent =
  | { type: 'output'; harness: Harness; session: string; cwd: string; transcript?: string; output: ToolOutput; /** Puts new text in the tool's own output shape; null if that would lose something. */ replace?: (text: string) => unknown }
  | { type: 'compact' | 'meta'; harness: Harness; session: string; cwd: string; transcript?: string }
  | { type: 'ignore' };

export interface LogEntry {
  v: 1;
  type: 'output';
  t: string;
  session: string;
  harness: Harness;
  agent: string;
  label: string | null;
  tool: string;
  kind: Kind;
  rule: string;
  /** Estimated tokens the model is sent today. */
  original: number;
  /** Estimated tokens it would be sent with trimming on, notice included. */
  sent: number;
  /** The part of `sent` that is the trim notice or pointer. */
  notice: number;
  /** Estimated tokens the tool produced before the harness's own shortening. */
  full: number;
  sized: boolean;
  hash: string;
  key: string | null;
  failed: boolean;
  spilled: boolean;
  readsArchive: boolean;
  /** A shell command that only prints files, so its output is really a file read. */
  printsFiles: boolean;
  id: string;
  ms: number;
  /** Set when the output really was replaced, rather than only measured. */
  on?: true;
}
export interface MarkEntry { v: 1; type: 'compact' | 'meta'; t: string; session: string; harness: Harness; transcript?: string }
export type Entry = LogEntry | MarkEntry;
