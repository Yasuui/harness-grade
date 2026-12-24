# Decisions

## 1. Check facts instead of wording (December 2026)

Version 1 looked for signs of a good file: headings, words such as "verify" and "done when", the number of backticked paths. A file made only of those words, next to nine empty files with the right names, scored 80, a B+. A linter that can be satisfied by vocabulary teaches people to write vocabulary.

Version 2 asks questions the repository can answer. Does the path exist? Is there a script with that name? How many bytes does this agent keep? The same trick now scores an F, and a test keeps it that way.

What we gave up: the workflow-fit score, and any opinion about tone or structure.

## 2. Score each agent on what it loads

"Has an AGENTS.md" is not the same as "the agent sees it". Claude Code skips `AGENTS.md` when a `CLAUDE.md` exists and does not import it. Codex stops at 32 KiB, Antigravity at 24,000 bytes. So the engine first works out each agent's context and then grades that text.

## 3. No model in the loop

Version 1 planned a written critique from a model. It was never built, and it is gone from the plan. The findings already carry a file, a line, a fix and a source. A model would add cost, a key to protect, and a different answer each time.

## 4. Do not claim that a high grade makes agents better

[Gloaguen et al.](https://arxiv.org/abs/2602.11988) measured four coding agents. Files written by developers raised success by about 4% on average and added up to 19% cost. Generated files lowered it. [Khatri](https://arxiv.org/abs/2607.27250) found no measurable change in correctness in a small study of two agents.

So size costs points, overviews earn none, and the README says what the grade does not mean.

## 5. Run in the visitor's browser

The engine is plain TypeScript with no dependencies, so the site does not need a server. It makes two GitHub API calls to pin a commit and list its files, then reads files from `raw.githubusercontent.com`. There is no key to leak, no bill to run up, and no URL fetcher to abuse. The cost is GitHub's limit of 60 unsigned API calls an hour per visitor, which is about 30 audits.

## 6. Prefer silence to a wrong accusation

A tool that calls a correct line broken gets switched off. References that might belong to another repository, a generated folder or an example are counted as unchecked. The measured result is in [CALIBRATION.md](CALIBRATION.md).

## 7. Does this still make sense? (December 2026)

Models and their tools improved while this was being built, so the idea had to be checked again.

- **What got stronger.** Agents now follow these files closely, including when they are wrong. [Xu and Wu](https://arxiv.org/abs/2610.30571) gave Claude Code and Codex an outdated instruction in 40 small synthetic projects. 90% of choices followed the file and 4% followed the code.
- **What got weaker.** Claude Code added [`/doctor prompt-audit`](https://code.claude.com/docs/en/memory), which finds dead references and contradictions using the model. Several other linters check stale paths too.
- **What is left.** No agent tells you what a different agent sees. That matters when people on one repository use different agents, and it can run on every pull request because the answer never changes. So the report now opens with that, and the grade comes second.

The idea of removing rules one at a time and measuring the effect was dropped. It is a research project, not part of this tool.
