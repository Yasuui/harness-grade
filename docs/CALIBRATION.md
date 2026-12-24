# How often is it wrong?

Measured on 2026-12-24 with the 142 public repositories in [`calibration.json`](calibration.json), each pinned to a commit. 119 of them load instructions for at least one agent at the root.

| | Tuned on these | Never used for tuning |
| --- | --- | --- |
| Repositories | 92 | 50 |
| References checked | 7,920 | 2,126 |
| Left unchecked as ambiguous | 1,682 | 435 |
| Reported as broken | 7 | 1 |
| Correct, judged by hand | **7** | **0** |

Of the 8 reports, only one was in a file that loads at the root, so only one cost a repository points. The rest are in nested files and are shown without a score.

All 7 correct ones come from repositories the rules were tuned on. On the 50 fresh ones, the single report was wrong: `just napi` in oxc, where the sentence says "in react/compiler", which is another repository. That is too little evidence for a precision figure. What the table does show is that it rarely accuses anyone: one false report in about 10,000 checked references.

## What it misses

To measure misses, the script takes a path the engine confirmed, deletes it from the listing and grades again. Of 3,510 deletions, 1,787 (**51%**) were noticed, and 665 (**19%**) were reported as broken. The others that it noticed appear as worth a look, which costs nothing. The rest are mostly two-word names such as `docs/engine`, or paths near wording such as "create", "generated" or "in the other repo", where the engine chooses not to guess.

## How the rule got here

The first rule called every absent path broken. On repositories it had not seen, that was right 9 times out of 32. The false alarms were paths in other repositories, module names, output folders and examples. Adding exceptions for each kind did not carry over to the next set of repositories.

The real breaks had something in common: most were files that had moved. So now only provable breaks cost points: a dead Markdown link, a script nobody defines, or a distinctive file name that exists in exactly one other place, which the report then names. A path that is just absent is listed as worth a look and costs nothing.

Measuring misses also found a bug. The placeholder check for names such as `YOUR_NAME` ignored case, so every `snake_case` path had been skipped.

## What the repositories show

These are results of the rules in [RUBRIC.md](RUBRIC.md) applied to the 119, not opinions about the projects.

- In 25 (21%), at least one of the three agents gets nothing, misses a file or loses the end of one. Some of these projects may only mean to support one agent. The list was picked by hand from well-known repositories, so it is not a random sample.
- 6 have a root file that Antigravity cuts off: `vercel/next.js`, `apache/airflow`, `PostHog/posthog`, `Comfy-Org/ComfyUI_frontend`, `dotnet/aspire` and `BerriAI/litellm`. Codex also cuts the first and the fifth.
- 5 have an `AGENTS.md` that Claude Code does not read, because a `CLAUDE.md` sits beside it without importing it: `browser-use/browser-use`, `nrwl/nx`, `ollama/ollama`, `excalidraw/excalidraw` and `getzep/graphiti`.
- 30 load more than 200 lines into Claude Code on every run.
- The median score is 95, and the middle half is between 84 and 100. Well-known repositories mostly keep their instructions true. The points they lose are mostly for size and cut-offs.

## Run it again

```bash
npm run calibrate                      # about a minute after the first download
npm run calibrate -- --only=unseen     # one set
npm run calibrate -- --recall          # adds the deletion test
npm run calibrate -- --suspects        # also lists the unscored ones
```
