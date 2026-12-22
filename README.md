# ctxkeep

ctxkeep measures how many tokens tool outputs add to a Claude Code or GitHub Copilot CLI session, and how many a set of trim rules would remove.

By default it only **observes**: the hook logs the original size of each tool output and the size it would have sent. It changes nothing, prints nothing and always exits 0.

`init --on` installs an **experimental** mode for Claude Code that really trims, built to compare sessions with and without it. It saves each full output in `.ctxkeep/` before the model is sent less. Any error leaves the original output unchanged.

- [Findings](docs/findings.md): what each harness really does, tested, and where the spec was wrong
- [First savings report](docs/savings-report.md)
- [With and without trimming](docs/with-without.md): one real task, four runs per side, no measurable saving
- [Cache POC](poc/README.md): a proxy and simulator for cheaper use of the prompt cache
- [Cloud setup](docs/cloud-setup.md): the setup script to paste, and its limits

## Use

Needs Node 22. No runtime dependencies, no network calls.

```bash
node dist/ctxkeep.mjs init          # this repository: .claude/ and .github/hooks/
node dist/ctxkeep.mjs init --user   # every repository of this user: ~/.claude/
node dist/ctxkeep.mjs report        # latest session; --all for every session, --json for scripts
node dist/ctxkeep.mjs replay <transcript.jsonl>   # the same report for a session that had no hook
node dist/ctxkeep.mjs purge         # delete the logs
```

Installing both ways is safe: each tool call is logged once. `CTXKEEP=off` disables the hook, and `CTXKEEP_DIR` moves the log.

The log is in `.ctxkeep/`, which hides itself from git. In observe mode it holds token counts, tool names and hashes, never outputs, commands or paths. With `--on`, the folder also holds the full text of trimmed outputs, including any secrets in them. Logs older than 7 days are deleted when a session starts.

Limits, error patterns and excluded tools can be set in `ctxkeep.json`; the names and defaults are in `src/core/config.ts`. Prices are in `prices.json`. A model that is not listed gets token counts but no costs.

## Develop

```bash
npm ci
npm run check    # typecheck, build, tests
```

`dist/ctxkeep.mjs` is committed, and CI fails if it does not match the source. `bench/harness/` holds the scripts that produced the findings: they run the real harnesses against a local stand-in for the model API.
