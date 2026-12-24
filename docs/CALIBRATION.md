# How often is it wrong?

Measured on 2026-12-24 with the 142 public repositories in [`calibration.json`](calibration.json), each pinned to a commit. 119 of them load instructions for at least one agent at the root.

| | Tuned on these | Never used for tuning |
| --- | --- | --- |
| Repositories | 92 | 50 |
| References checked | 7,950 | 2,152 |
| Left unchecked as ambiguous | 1,648 | 409 |
| Scored as broken | 7 | 1 |
| Correct, judged by hand | **7** | **0** |

So 7 of 8 accusations held up, and one in about 10,000 checked references was a false alarm. The one mistake is `just napi` in oxc: the sentence says "in react/compiler", which is another repository.

Eight findings are too few to state a precision with confidence. Read the table as "it rarely accuses anyone", not as "it is 88% accurate".

## What it misses

To measure misses, the script takes a path the engine confirmed, deletes it from the listing and grades again. The deletion was noticed 1,778 times out of 3,510, which is **51%**. The rest are mostly two-word names such as `docs/engine`, or paths near wording such as "create", "generated" or "in the other repo", where the engine chooses not to guess.

## How the rule got here

The first rule called every absent path broken. On repositories it had not seen, that was right 9 times out of 32. The false alarms were paths in other repositories, module names, output folders and examples. Adding exceptions for each kind did not carry over to the next set of repositories.

The real breaks had something in common: most were files that had moved. So now only provable breaks cost points: a dead Markdown link, a script nobody defines, or a distinctive file name that exists in exactly one other place, which the report then names. A path that is just absent is listed as worth a look and costs nothing.

Measuring misses also found a bug. The placeholder check for names such as `YOUR_NAME` ignored case, so every `snake_case` path had been skipped.

## What the repositories show

These are results of the rules in [RUBRIC.md](RUBRIC.md) applied to the 119, not opinions about the projects.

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
