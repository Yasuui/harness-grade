# harness-grade

**What do your coding agents actually read, and is it still true?**

Claude Code, Codex and Antigravity each load a different set of instruction files, and each drops things without telling you. harness-grade works out what every one of them sees in a repository, then checks each path and command in those files against the code.

```text
$ npx github:Yasuui/harness-grade vercel/next.js

  vercel/next.js at f4e2a01
  B+  87/100

  Claude Code  A-  91  loads AGENTS.md (561 lines, ~8.5k tokens)
  Codex        B   85  loads AGENTS.md (561 lines, ~8.2k tokens, cut short)
  Antigravity  B   85  loads AGENTS.md (561 lines, ~6.0k tokens, cut short)

  Fix first
  x 561 lines load on every run
      AGENTS.md
      Aim for under 200. Move detail to linked docs, path-scoped rules or skills.
  x Antigravity cuts a rule file at 24,000 bytes. AGENTS.md is 33,882.  [Antigravity]
      AGENTS.md:430  provider, such as a password manager or hardware-backed key.
  ...
```

No model is involved, so the same commit always gets the same grade.

## Use it

```bash
npx github:Yasuui/harness-grade            # this folder, private repos included
npx github:Yasuui/harness-grade owner/repo # any public repo
npx github:Yasuui/harness-grade . --min 80 # exit code 1 below 80
```

On every pull request, with the findings shown on the lines they are about:

```yaml
- uses: actions/checkout@v7
- uses: actions/setup-node@v7
  with: { node-version: 24 }
- uses: Yasuui/harness-grade@main
  with: { min: 80 }
```

There is also a [web page](site) that runs the same engine in your browser. It needs Node 22.18 or newer, and the engine has no runtime dependencies.

## What it checks

| | Points | Question |
| --- | --- | --- |
| **Loads** | 20 | Does the agent get the instructions, whole? |
| **True** | 30 | Do the paths and commands it names exist? |
| **Lean** | 15 | How much context does it cost on every run? |
| **Verifiable** | 25 | Is there a working test command, and does CI run it? |
| **Guarded** | 10 | Are limits written down, and enforced by more than text? |

Every finding has a file, a line, a fix and a link to the vendor's page behind the rule. The full table is in [the rubric](docs/RUBRIC.md).

## How it works

```mermaid
flowchart LR
  A[Folder on disk] --> C[collect]
  B[GitHub, pinned to a commit] --> C
  C -->|snapshot| D[load: what each agent sees]
  C -->|snapshot| E[refs: paths and commands]
  D --> F[grade]
  E --> F
  F --> G[terminal, JSON, Markdown, PR annotations, web page]
```

Only `collect` does any I/O. Everything after it is a pure function of the snapshot, which is why one engine serves the CLI, the Action and the browser, and why the tests need no network.

## How much to trust it

- **A high grade does not mean the agent will do better work.** [Research from ETH Zürich](https://arxiv.org/abs/2602.11988) found small gains at best from these files, and a higher cost. This tool checks that your instructions arrive, are true and are short. It does not measure their effect.
- **It rarely accuses anyone wrongly, and the evidence is thin.** On 142 public repositories and about 10,000 references, it reported 8 as broken. All 7 on the repositories it was tuned on were right. The only one on 50 fresh repositories was wrong. [How that was measured](docs/CALIBRATION.md).
- **It misses about half.** When a path might belong to another repo or be an example, it stays quiet.
- **It knows the documented defaults.** Your global files and custom limits can change what loads.

The reasons behind these choices, including why version 1 was thrown away, are in [the decision log](docs/DECISIONS.md).

## Next

Ablation: remove one rule, run the same tasks in the real agent, and measure whether anything changes. That would show whether an instruction earns its place.

## Licence

MIT. Built by [Yonis Diriye](https://diriye.ca). Wrong finding? [Open an issue](https://github.com/Yasuui/harness-grade/issues) with the repo and line, or see [CONTRIBUTING](CONTRIBUTING.md).
