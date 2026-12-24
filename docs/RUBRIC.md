# Rubric v2

100 points, twelve checks, five questions. Each agent gets its own score, because each one loads different files.
The overall score is the mean of the agents the repository is set up for. Ask for an agent with `--agent` and it counts even if nothing loads.

The weights live in `src/grade.ts`. A test checks that they add up to 100.

| Question | Check | Points | How it is earned |
| --- | --- | --- | --- |
| **Loads**: does the agent get the instructions? | Has an entry file it reads | 10 | Any non-empty entry file |
| | Shared instructions reach it | 5 | No `AGENTS.md` or `CLAUDE.md` at the root that this agent misses |
| | Nothing is cut off or dropped | 5 | No file over the agent's limit, no rule file it ignores |
| **True**: do the things it names exist? | Paths | 15 | `1 - 3 x broken / checked`, at most 0.85 with any break |
| | Commands | 15 | Same formula |
| **Lean**: what does it cost on every run? | Size | 10 | Full up to 200 lines, none from 600, straight line between |
| | Repetition | 5 | At most 10% of the text loads twice |
| **Verifiable**: can the agent prove its work? | Test command | 10 | Named, exists, and does something |
| | Lint or type check command | 5 | Named, and it exists |
| | CI runs tests | 10 | Full with a test step, 40% for CI without one |
| **Guarded**: are there limits? | Written down | 5 | One line that says what not to do |
| | Enforced | 5 | A hook, permission rule, pre-commit check or CODEOWNERS |

A check that cannot apply is left out, and the rest are scaled to 100. Two rules stop easy points:

- If nothing in the instructions can be checked against the repository, **True** scores zero.
- Being short earns nothing unless something the file says turned out to be true.

## What each agent loads

At the start of a session in the repository root. Read from the vendors' docs on 2026-12-24.

| | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Entry files | `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`. `AGENTS.md` only when none exists | `AGENTS.override.md`, else `AGENTS.md` | `AGENTS.md` and `GEMINI.md`, together |
| Pulls in | `@path`, four hops | Nothing | `@[label](path)`. A bare `@path` is only a reference |
| Rule files | `.claude/rules/**/*.md` without `paths` | None | `.agents/rules/*.md` with `trigger: always_on` |
| Limit | None. The docs advise under 200 lines | 32 KiB in total | 24,000 bytes per file |
| Silently ignored | `AGENTS.md`, when a `CLAUDE.md` does not import it | `CLAUDE.md` | A rule file with no valid `trigger` |

When a file is cut off, that agent is graded only on the lines it gets. A test command past the limit earns it nothing, and a dead link there costs it nothing. The size check still counts the whole file, so being cut off never raises a score.

Sources: [Claude Code](https://code.claude.com/docs/en/memory), [Codex](https://developers.openai.com/codex/guides/agents-md), [Antigravity](https://antigravity.google/docs/rules).

## What it does not see

- Global files in your home folder, organisation policy, and settings that change these defaults, such as Codex's `project_doc_max_bytes`.
- Antigravity's shared 20,000-token budget for always-on rules. It only matters with several large files.
- Whether the advice is any good, or whether the agent follows it.
- Prose it cannot tie to the repository. Those references are counted as unchecked and shown in the report.
