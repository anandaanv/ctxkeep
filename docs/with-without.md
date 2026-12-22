# With and without trimming: pallets/click #3695

## Verdict

**On this task, ctxkeep's trimming saves nothing measurable.** Four runs per side in total, on two versions of the rules. Every result was correct.

## Three runs per side, second version of the rules

Version `a388544`: source files printed through the shell pass untouched. Same task and start commit as the first pair below, one identical prompt, neutral session titles. Cost is for the whole session.

| | Without | With |
|---|---|---|
| Cost per run | $0.976, $1.082, $0.885 | $0.995, $1.022, $0.982 |
| Mean | $0.981 | $0.999 (+1.9%) |
| API calls, mean | 9.7 | 9.3 |
| Cache write tokens, mean | 73,193 | 74,866 |
| Cache read tokens, mean | 1,062,089 | 1,039,648 |
| Output tokens, mean | 9,144 | 9,623 |
| Outputs trimmed per run | - | 1, 1, 1 (41, 91 and 42 lines hidden) |
| Trimmed outputs read back | - | 0 |
| Upstream tests | 3 of 3 pass | 3 of 3 pass |

- **The difference is noise.** Runs without trimming already differ by up to 22% among themselves. With this spread, showing a 5% saving would take about 34 runs per side, and a 10% saving about 8.
- **There was almost nothing left to trim.** The model already pipes test runs through `tail`, so the large outputs are source files it needs, which it reads once. Trimming those costs a read-back; leaving them alone leaves one small output per run.
- **Startup context is the larger share.** The system prompt, tools, skills and connectors present before the first tool call were 25 to 29% of each run's cost.
- **Limits:** one task, one model, short sessions of 8 to 12 calls. Long sessions, noisy builds and large MCP results could still behave differently.

## First pair, first version of the rules

One pair of cloud sessions, same prompt, same model, same start commit (`7df2f82`, just before the upstream merge). The task is the upstream change for issues #3099 and #3481; upstream touched 14 files. "Without" had the observe hook, which changes nothing. "With" had `init --user --on`.

Both are measured at the same point: the end of the first turn, before the measuring command ran.

| | Without | With | Change |
|---|---|---|---|
| Cost (real tokens x list price) | $0.942 | $0.958 | +1.7% |
| API calls | 9 | 12 | +3 |
| Cache write tokens | 72,103 | 62,569 | -13% |
| Cache read tokens | 948,061 | 1,278,882 | +35% |
| Output tokens | 8,780 | 10,077 | +15% |
| Upstream tests on the result | 1,934 passed, 0 failed | 1,936 passed, 0 failed | |

**Trimming did not save money here either.** It cut what was written to the cache, and the extra calls and output cost more than that.

- **Outputs trimmed:** 3. One was read back from the archive straight away (121 of its 162 hidden lines), at the price of one more call. It was a set of source files printed through the shell. After the first trim, also a source print, the model read files in smaller pieces. The third was a command's edit and diff output, and nothing was read back.
- **Not caused by trimming:** a docs build that hung in the "with" run took a few extra calls. In the other direction, "with" started with a warmer prompt cache (4,325 fewer tokens written on the first call, about $0.034).
- **Both models noticed ctxkeep** and looked at its files, so neither run is blind.
- **One pair proves little.** Differences between runs of the same task can be larger than the effect. Three runs per side are the minimum for a verdict.

The observe report for the "without" run had predicted a 10.2% saving. It assumes no extra calls, and one extra call costs about 2% of a session this size.

What changed as a result: source files printed through the shell now pass untouched, also when they are joined with `grep` or `ls`. Logs, test output and diffs are still trimmed. The report had also missed the read-back, because the model used a relative path; that is fixed.
