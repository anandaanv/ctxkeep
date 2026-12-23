# POC: spend less on the prompt cache

Question: if old tool output is dropped from later requests and only the lines the model cites are kept, how do we still get cache hits?

**Answer so far: show each output once, behind the cache marker, and keep only the cited lines from the next request on.** But a 5-minute cache kept alive with pings gives most of the saving and hides nothing from the model.

Estimated on three real Click runs and one long session, from recorded token counts and times (`node poc/cache-sim.mjs`). The simulator lands within 3% of the real cost.

| Strategy | Click runs, 8-12 calls | Long session, about 117 calls |
|---|---|---|
| Today: 1-hour cache, keep everything | $2.94 | $16.9 |
| 5-minute cache | -22% | **+7%**: pauses let the cache expire |
| 5-minute cache with pings | **-22%** | **-14%** |
| 1-hour cache, drop after one look, keep 10% | -20% | -19% |
| Same, keep 30% | -12% | -13% |
| 5-minute cache with pings, and drop after one look, keep 10% | **-29%** | **-27%** |
| 1-hour cache, drop after two looks, keep 10% | +2% | -6% |
| 1-hour cache, drop old outputs in batches | 0 to +39% | +13 to +26% |

## What decides the cost

- **Writes, not hits.** A 1-hour write costs 40 times a read. Dropping after one look has a *lower* hit rate than today (91% against 94%) and still costs less.
- **Never remove something that is already cached.** Everything behind it is written again. That is why batches lose.
- **Put the marker in front of a new output.** It is then paid once as plain input and never written.
- **Mind the saved thinking.** Newer models tie each thinking block to everything in front of it and reject a request where that changed ([docs](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking)). So when an output is cut, the one reply that saw it in full loses its thinking. Later replies keep theirs. `fake-api.mjs` enforces the rule. What the lost thinking does to the quality of the work is not measured yet.
- **No state.** `rewrite.mjs` works from the request alone, so a dropped output is byte-identical every time.

## What is tested, and what is not

- With the real `claude` CLI against `fake-api.mjs`, which bills by the cache rules: every call read exactly the prefix that the previous call had left. Pings carried the cache over pauses longer than its lifetime.
- **Barely tested: how well a real model cites** (one run, see below). The fake model cites the first 10% of each output. If it cites too little, it has to fetch the output again; the simulator's last column shows how many extra calls each strategy can afford.
- Pings after the last call are wasted: up to 13 of them, about $0.03 each at 150,000 tokens. The estimates leave that out.
- Line numbers make a new output about 15% larger, more when its lines are short.
- Dollars are list prices. On a subscription they stand in for usage limits.

## One real run with only the 5-minute setting

The same Click task, with Claude Code's own `CLAUDE_CODE_PROMPT_CACHE_TTL=5m` and no proxy: **$1.05, against $0.98 on average with the 1-hour cache.** That is not a fair comparison. The earlier runs found about 64,000 tokens of starting context already cached; this one had to write them. Adjusted for that by calculation, it is 24-29% cheaper, close to the estimate. It is one run, so this is a hint and not a result. It also shows the catch: a session that starts more than five minutes after the last one pays for its starting context again.

## First real run through the proxy

The Click task once per strategy, side by side, on a Claude subscription (dollars are list prices):

| Strategy | Cost | Calls | Without output tokens | Hit rate | Own test suite |
|---|---|---|---|---|---|
| 1-hour cache, keep everything | $0.818 | 7 | $0.643 | 79.7% | passes |
| 5-minute cache, keep everything | $0.796 | 11 | $0.567 | 87.3% | passes |
| 5-minute cache, keep only cited lines | **$0.642** | 8 | **$0.425** | 71.3% | passes |

- The real API accepted every rewritten request: no errors and no rejected thinking. The model cited 7 of 8 outputs that it had answered.
- One run each, and the runs differ in calls and output, so the gaps are not reliable. The three-run comparison of the same setup varied by about 10% either way.
- A fairer view is the last run against itself. Had it dropped nothing, it would have cost about $0.64-0.69 with the 5-minute cache and $0.85-0.93 with the 1-hour cache (estimated from its log). So on a task this short, **most of the saving comes from the 5-minute cache, and the citations add 0-7%.** Longer sessions should gain more; that is not measured.

## Try it

    CTXKEEP_ARCHIVE=/tmp/ck CTXKEEP_LOG=/tmp/ck.jsonl CTXKEEP_TTL=5m CTXKEEP_KEEPALIVE=1 node poc/proxy.mjs 8787
    ANTHROPIC_BASE_URL=http://127.0.0.1:8787 claude

`CTXKEEP_DROP=0` changes only the cache handling. The proxy listens on localhost, passes credentials through, and logs token counts only. If a rewrite fails, the original request is sent.

## Compare on the real API, with your Claude login

    git clone https://github.com/pallets/click /tmp/click
    node poc/live.mjs /tmp/cache-live /tmp/click 7df2f82305f20f1611a9668b38d26933b648d807 poc/task-click.md

Run it on a machine where `claude` is signed in. It runs the same task three times at once (1-hour cache, 5-minute cache, and 5-minute cache with citations) and prints the real token counts of each. The runs count against your plan's limits; the dollar figures are list prices for comparison only. Setting just `ANTHROPIC_BASE_URL` keeps the subscription login active ([docs](https://code.claude.com/docs/en/llm-gateway)); the proxy forwards the login header and does not store or log it. It sends no keep-alive pings in this mode, because those would be requests that Claude Code did not make.

It lets Claude run shell commands without asking, so use a machine or container where that is fine. The starting context may already be cached for some runs, so compare the write and read counts too, and check each `change.patch` with the test suite.

`CTXKEEP_USE_API_KEY=1` uses `ANTHROPIC_API_KEY` instead and adds the ping strategies. That costs real money, about $3 per run at most (`BUDGET`).

### Long session: do citations pay off?

    git -C . pull && node poc/live.mjs /tmp/cache-long /tmp/click 7df2f82305f20f1611a9668b38d26933b648d807 poc/long/tasks.json 2>&1 | tee /tmp/cache-long-result.txt
    for a in baseline drop; do echo $a; PYTHONPATH=/tmp/cache-long/$a/work/src python3 poc/long/check.py; done

Eight real Click issues, one after another in one session, with the 1-hour cache: everything kept (`baseline`) against cited lines only (`drop`). Each run stops at about $10 list price. The result line also says how often a dropped output was fetched back and what the same run would have cost with nothing dropped. `check.py` tests each issue from the outside: 0 of 8 pass before the work, and 8 of 8 with Click's own fixes.

Without the proxy, `CLAUDE_CODE_PROMPT_CACHE_TTL=5m` sets the 5-minute cache in Claude Code itself, without pings.
