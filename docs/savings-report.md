# First savings report

> These numbers come from the first rules, which also trimmed source files printed through the shell. Those now pass untouched, so today's rules would save less.

2026-12-22, Claude Code 2.1.355, observe mode.

## Result

The M0 gate asks for at least 10% possible net savings. The answer depends on how tokens are counted:

| | Net cost saved, five cloud sessions pooled |
| --- | --- |
| Counted as the spec says, characters / 4 | **7.8%**: below the gate |
| Counted at the measured 1.6 to 2.2 characters per token | **15.9%**: above the gate |

The second count is closer to the truth (see below). It is still an upper limit, because observe mode cannot show extra calls caused by hiding something. **These sessions do not settle the gate.** They were short, read-only tasks written for this test. The one long working session measured came out much lower, at 2.5%, or 4.6% at the measured rate.

## Sessions

"Saved" is estimated. "Actual cost" is real usage from the transcript at list price.

| Session | Install | Outputs | Would trim | Net tokens saved | Saved | Actual cost | Share | Share, measured rate |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A: review a small TypeScript repository | setup script | 10 | 2 | 9,848 | $0.0422 | $0.4352 | 9.71% | 20.34% |
| B: check arithmetic in the same repository | committed files | 7 | 0 | -24 | -$0.0001 | $0.3250 | -0.03% | -0.07% |
| C: review with a subagent | both | 15 | 5 | 8,535 | $0.0263 | $0.5830 | 4.51% | 11.07% |
| D: trace a code path in a Spring Boot repository | setup script | 14 | 7 | 20,014 | $0.0876 | $0.5121 | 17.11% | 31.39% |
| E: started with no repository | setup script | 6 | 1 | 1,731 | $0.0069 | $0.2253 | 3.07% | 7.31% |
| **Pooled** | | 52 | 15 | 40,104 | $0.1629 | $2.0806 | **7.83%** | **15.86%** |

The long session, replayed from its transcript with no hook: 100 outputs, 5 trimmable, 13,619 net tokens, $0.19 of $7.69.

Each report ran as the session's last step, so the final reply is not in it.

## What the savings consist of

- **Much of it is files printed through the shell.** The spec passes file reads through untouched, because the model needs exact text to edit. But models often read files with `cat` or `sed -n`, and the shell rule trims those. In replays that include a short follow-up turn, passing them through cuts A from 8.21% to 4.44% and D from 14.25% to 9.74%. The report now shows this split. It recognises only commands that do nothing but print files, so it understates the effect.
- **No repeat read was trimmed** in any of these sessions.
- **The harness already does part of the job.** It moved about 15,300 tokens to disk in A, 7,300 in B and 72,500 in the long session. None of that is counted as saved.

## Characters per token

The spec estimates tokens as characters / 4. Real prompt growth in the transcripts gives 1.63 to 2.18 characters per token.

Text the harness adds between calls could distort that. So the long session was checked using only the 24 gaps where no such text was recorded: the fit is 2.06 characters per token, with an intercept of about zero. The spec's figure undercounts these outputs by about half.

The trim limits use the same estimate, so "2,000 tokens" is really about 3,900.

## Hook time

The median per session was 23 to 41 ms, and the slowest call took 65 ms, against a target of 150 ms. All calls that ran were logged. In E, coverage reads 85.7% because one of seven calls was refused by the permission check, so no hook fired for it.
