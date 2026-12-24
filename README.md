# harness-grade

**Do Claude Code, Codex and Antigravity get the same instructions from your repo, and are those instructions still true?**

```text
$ npx github:Yasuui/harness-grade vercel/next.js

  vercel/next.js at f4e2a01
  B+  87/100  Codex and Antigravity lose the end of AGENTS.md.

  Claude Code  A-  91  loads AGENTS.md (561 lines, ~8.5k tokens)
  Codex        B   85  loads AGENTS.md (561 lines, ~8.2k tokens, cut short)
  Antigravity  B   85  loads AGENTS.md (561 lines, ~6.0k tokens, cut short)

  Fix first
  x 561 lines load on every run
      AGENTS.md
      Aim for under 200. Move detail to linked docs, path-scoped rules or skills.
  ...
```

## Why I built it

I use Claude Code, Codex and Antigravity on the same repos. Each one picks different instruction files, and each drops things without telling you:

- Claude Code ignores `AGENTS.md` when there is a `CLAUDE.md` that does not import it.
- Codex stops reading at 32 KiB.
- Antigravity cuts each file at 24,000 bytes.

That matters because agents do what these files say, even when the file is wrong. In [a 2026 study](https://arxiv.org/abs/2610.30571) of Claude Code and Codex on 40 small test projects, 90% of choices followed an outdated instruction instead of the code.

## What I found

I ran it on 119 well-known public repos that have agent instructions. **In 25 of them, at least one of the three agents gets nothing, misses a file or loses the end of one.** The list includes React, Next.js, Deno and Excalidraw. [Method and limits](docs/CALIBRATION.md).

## Who it is for

- **Teams** where people use different coding agents on one repo.
- **Open-source maintainers**, who cannot choose which agent a contributor uses.

If everyone uses Claude Code, run its own `/doctor prompt-audit` instead. It goes deeper, because a model reads the files.

## Use it

```bash
npx github:Yasuui/harness-grade            # this folder, private repos included
npx github:Yasuui/harness-grade owner/repo # any public repo
```

To catch problems on every pull request:

```yaml
- uses: actions/checkout@v7
- uses: actions/setup-node@v7
  with: { node-version: 24 }
- uses: Yasuui/harness-grade@main
  with: { min: 80 }
```

It needs Node 22.18 or newer and has no runtime dependencies. No model is involved, so the same commit always gets the same answer.

## How it works

1. **Collect** the instruction files, scripts and file list, from a folder or from GitHub.
2. **Load**: apply each vendor's published rules to work out what that agent receives.
3. **Check** every path and command in that text against the repo.
4. **Report** the gaps first, then a grade out of 100. [How points work](docs/RUBRIC.md).

Only the first step reads anything. The rest is plain functions, so one engine runs in the terminal, in GitHub Actions and in [the web page](site).

## How far to trust it

- **It is careful.** Across 142 repos and about 10,000 references it reported 8 as broken. 7 were right. The wrong one was the only report on the 50 repos I had not tuned it on, so the evidence is thin.
- **It misses about half.** When a path might be an example or belong to another repo, it stays quiet.
- **A good grade does not promise better code.** It means the instructions arrive, are true and are short.

[Why it is built this way](docs/DECISIONS.md), including why version 1 was thrown away.

MIT. Built by [Yonis Diriye](https://diriye.ca). Wrong finding? [Open an issue](https://github.com/Yasuui/harness-grade/issues).
