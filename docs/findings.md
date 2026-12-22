# M0 findings

Tested on 2026-12-22.

| Harness | Version | How it was tested |
| --- | --- | --- |
| Claude Code | 2.1.355 | Six real cloud sessions, plus the real CLI against a local stand-in for the model API, which records exactly what the model is sent |
| Copilot CLI | 1.0.129 | The real CLI against the same stand-in, using its own-key model option |
| Copilot in VS Code | 1.151.1, built-in extension 0.79.0 | **Not tested live.** Code reading only |
| Node | 22.24.0 | |

## Open questions

### Do hooks written to `~/.claude/settings.json` by a setup script load?

**Yes.** They loaded in cloud sessions on two different repositories, and in one that started with no repository and cloned one later.

Not tested:
- **Two repositories in one session.** The test session was refused permission to add the second. Nothing suggests a user-level hook would depend on it. To test: start a session with two repositories in an environment that has the script.
- **Project threads.** They can't be started from a session. To test: select the environment in a project, start a thread and run the report.

### Does `updatedToolOutput` work in a cloud session, and in what shape?

**Yes, for `Bash`, `Read` and MCP tools**, confirmed in a real cloud session.

| Tool | Shape the hook receives and must return |
| --- | --- |
| `Bash` | `{stdout, stderr, interrupted, isImage, noOutputExpected}`; stderr is already merged into stdout |
| `Read` | `{type, file: {filePath, content, numLines, startLine, totalLines}}`; line numbers are added after the hook |
| MCP | An array of content blocks, or the structured object; a plain string also works |
| `Grep`, `Glob` | Their own objects (local test only) |

A plain string for `Bash`, `Read`, `Grep` or `Glob` is ignored without an error, and the original is sent.

### Does a failed shell command reach the hook, and can its output be replaced?

| | Reaches a hook | Can be replaced |
| --- | --- | --- |
| Claude Code | Yes, as `PostToolUseFailure`, cut to about 10,000 characters | **No**, `updatedToolOutput` is ignored there |
| Copilot CLI, command exits non-zero | Yes, as a normal `postToolUse` | Yes |
| Copilot CLI, the tool itself fails | Yes, as `postToolUseFailure` | No |

In Claude Code, `grep` finding nothing counts as a success.

### Does Copilot in VS Code honor `modifiedResult`?

**Unknown.** Chat needs a GitHub sign-in, which was not available. The code suggests that it depends on the agent:
- The local chat agent's `PostToolUse` handling uses only `decision` and `additionalContext`. `modifiedResult` does not appear in that file.
- The separate agent host, now the default "Copilot" harness, does contain `modifiedResult` handling.

Needed: VS Code signed in to Copilot, with `bench/harness/probe-copilot.mjs` installed as a hook.

### What is Copilot's transcript format, and does it include token usage?

**JSON lines, and yes.** The CLI writes typed events to `~/.copilot/session-state/<id>/events.jsonl`. Each `session.usage_record` has input, cache read, cache write and output tokens; its input count includes cached tokens. `session.shutdown` has totals. Tool results are recorded as sent, after any replacement.

### Does either harness already shorten or deduplicate outputs?

**Both shorten. Neither deduplicated**: a second identical read was sent in full.

| | Limit | What the hook sees |
| --- | --- | --- |
| Claude Code, `Bash` | About 30,000 characters, then a preview of about 2 KB | stdout cut to 30,000 characters, plus the path of the full file |
| Claude Code, MCP | Between about 51,000 and 104,000 characters, then a short notice | Only the notice |
| Copilot CLI, shell and MCP | 20,480 bytes for shell; a 46.8 KB MCP result was also moved | Only the shortened text |

Setting `BASH_MAX_OUTPUT_LENGTH=100000` did not raise the Claude Code limit.

## What the spec got wrong

1. **Characters / 4 undercounts tokens by about half.** The measured rate is about 2. This decides the M0 gate: see the [savings report](savings-report.md).
2. **The shell rule trims file reads.** Models read files with `cat` and `sed -n`, which the spec's "file reads pass through" rule does not cover. In a [real run](with-without.md) the model fetched the hidden part straight back, so these now pass untouched.
3. **Failed commands can't be trimmed in Claude Code.** The error-pattern rule therefore only helps commands that exit 0.
4. **A hook can't archive every output byte for byte.** Above the harness limit it receives a cut version. The archive must copy the file the harness saved.
5. **Replacing a shortened `Bash` output needs an extra step.** Changing `stdout` has no effect unless `persistedOutputPath` and `persistedOutputSize` are removed too.
6. **"The committed copy runs and the other exits" is unsafe.** Committed hooks don't load in every session, so checking for the file could leave neither running. ctxkeep lets the first copy to claim a call log it.
7. **The committed file set fires twice in Copilot CLI.** It also runs hooks from `.claude/settings.json`. The same claim handles this.
8. **Cache writes mostly cost 2 times base input, not 1.25.** The main session's writes in these cloud sessions were all one-hour writes. The subagent's were five-minute.
9. **Observe mode can't measure the re-fetch rate or kept-line use.** Nothing is hidden, so the report marks both as not measurable.

## Hook failures

Exit 1, exit 2, invalid output, `{}` and a hang all left Claude Code's original output in place. A hook that hangs does block the session, so the installed hooks have a 5-second timeout and ctxkeep stops itself after 2 seconds.

A review during the test sessions found that a deleted working directory made the hook exit 1, and that a full disk could damage the log. Both are fixed and have tests.

The pinned build in the setup script includes those fixes. It was installed from the script in a scratch home folder. The cloud sessions installed an earlier build with the same script.
