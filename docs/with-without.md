# With and without trimming: pallets/click #3695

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

**Trimming did not save money here.** It cut what was written to the cache, and the extra calls and output cost more than that.

- **Outputs trimmed:** 3. One was read back from the archive straight away (121 of its 162 hidden lines), at the price of one more call. It was a set of source files printed through the shell. After the first trim, also a source print, the model read files in smaller pieces. The third was a command's edit and diff output, and nothing was read back.
- **Not caused by trimming:** a docs build that hung in the "with" run took a few extra calls. In the other direction, "with" started with a warmer prompt cache (4,325 fewer tokens written on the first call, about $0.034).
- **Both models noticed ctxkeep** and looked at its files, so neither run is blind.
- **One pair proves little.** Differences between runs of the same task can be larger than the effect. Three runs per side are the minimum for a verdict.

The observe report for the "without" run had predicted a 10.2% saving. It assumes no extra calls, and one extra call costs about 2% of a session this size.

What changed as a result: source files printed through the shell now pass untouched, also when they are joined with `grep` or `ls`. Logs, test output and diffs are still trimmed. The report had also missed the read-back, because the model used a relative path; that is fixed.
