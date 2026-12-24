import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { collect, githubSource, grade, parseRepo, SourceError, toAnnotations, toMarkdown, toText } from "../src/index.ts";
import { localSource } from "../src/sources/local.ts";
import { gradeFiles } from "./helpers.ts";

describe("parseRepo", () => {
  it("reads the forms people paste", () => {
    const next = { owner: "vercel", repo: "next.js" };
    for (const text of ["vercel/next.js", "https://github.com/vercel/next.js", "github.com/vercel/next.js.git", " http://www.github.com/vercel/next.js/ ", "git@github.com:vercel/next.js.git", "https://github.com/vercel/next.js?tab=readme#x"]) {
      assert.deepEqual(parseRepo(text), next, text);
    }
    assert.deepEqual(parseRepo("vercel/next.js@canary"), { ...next, ref: "canary" });
    assert.deepEqual(parseRepo("https://github.com/vercel/next.js/tree/feat/x"), { ...next, ref: "feat/x" });
  });
  it("refuses everything else", () => {
    for (const text of ["", "next.js", "https://evil.com/a/b", "a/b/c", "../..", "a/..", "a b/c", "-a/b", "a/b@../../x", "javascript://a/b"]) assert.equal(parseRepo(text), null, text);
  });
});

const SHA = "a".repeat(40);
function fakeGitHub(tree: { path: string; mode?: string; type?: string }[], files: Record<string, string>, extra: Partial<Record<"commit" | "tree", () => Response>> = {}) {
  const seen: { url: string; auth: string | null }[] = [];
  const get = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    if (url.includes("/commits/")) return extra.commit?.() ?? new Response(SHA);
    if (url.includes("/git/trees/")) return extra.tree?.() ?? Response.json({ tree });
    const path = decodeURIComponent(url.split(`${SHA}/`)[1] ?? "");
    return path in files ? new Response(files[path]) : new Response("", { status: 404 });
  }) as typeof fetch;
  return { get, seen };
}

describe("githubSource", () => {
  it("pins a commit, follows links and never sends the token to the file host", async () => {
    const { get, seen } = fakeGitHub([{ path: "AGENTS.md", type: "blob" }, { path: "CLAUDE.md", type: "blob", mode: "120000" }, { path: "docs", type: "tree" }], { "AGENTS.md": "Run `npm test`.", "CLAUDE.md": "AGENTS.md" });
    const snapshot = await collect(await githubSource({ owner: "a", repo: "b" }, { fetch: get, token: "secret" }));
    assert.equal(snapshot.commit, SHA);
    assert.equal(snapshot.links.get("CLAUDE.md"), "AGENTS.md");
    assert.equal(seen.filter((s) => s.url.startsWith("https://api.github.com/")).length, 2);
    for (const { url, auth } of seen) assert.equal(auth, url.startsWith("https://api.github.com/") ? "Bearer secret" : null, url);
  });
  it("reads a private repository through the API when there is a token", async () => {
    const { get, seen } = fakeGitHub([{ path: "AGENTS.md", type: "blob" }], {});
    const api = (async (input: string | URL | Request, init?: RequestInit) => (String(input).includes("/contents/AGENTS.md") ? new Response("private") : get(input, init))) as typeof fetch;
    const snapshot = await collect(await githubSource({ owner: "a", repo: "b" }, { fetch: api, token: "secret" }));
    assert.equal(snapshot.files.get("AGENTS.md"), "private");
    assert.ok(seen.every((s) => s.auth === null || s.url.startsWith("https://api.github.com/")));
  });
  it("explains what went wrong", async () => {
    const code = (res: () => Response) => githubSource({ owner: "a", repo: "b" }, { fetch: fakeGitHub([], {}, { commit: res }).get }).then(() => "none", (e: unknown) => (e as SourceError).code);
    assert.equal(await code(() => new Response("", { status: 404 })), "missing");
    assert.equal(await code(() => new Response("", { status: 409 })), "empty");
    assert.equal(await code(() => new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0" } })), "limited");
    assert.equal(await code(() => new Response("<html>")), "network");
  });
  it("says so when GitHub cuts the listing short", async () => {
    const { get } = fakeGitHub([], {}, { tree: () => Response.json({ tree: [{ path: "AGENTS.md", type: "blob" }], truncated: true }) });
    assert.match(grade(await collect(await githubSource({ owner: "a", repo: "b" }, { fetch: get }))).limits.join(), /cut the file list short/);
  });
  it("accuses nothing of being missing when the listing is short", async () => {
    const text = "Read [the guide](docs/guide.md) and `src/deep/thing.ts`. Run `npm run lint`, `make deploy` and `go test ./...`.";
    const tree = (truncated: boolean) => () => Response.json({ tree: [{ path: "AGENTS.md", type: "blob" }, { path: "src/a.ts", type: "blob" }], truncated });
    const run = async (truncated: boolean) => grade(await collect(await githubSource({ owner: "a", repo: "b" }, { fetch: fakeGitHub([], { "AGENTS.md": text }, { tree: tree(truncated) }).get })));
    const whole = (await run(false)).counts;
    assert.deepEqual([whole.paths.broken, whole.paths.suspect, whole.commands.broken], [1, 1, 3]);
    const short = (await run(true)).counts;
    assert.deepEqual([short.paths.broken, short.paths.suspect, short.commands.broken], [0, 0, 0]);
  });
});

describe("local folder and CLI", () => {
  let dir = "";
  const cli = (...args: string[]) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [fileURLToPath(new URL("../src/cli.ts", import.meta.url)), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (error) {
      const e = error as { status: number; stdout: string; stderr: string };
      return { code: e.status, out: e.stdout + e.stderr };
    }
  };
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "hg-"));
    mkdirSync(join(dir, "repo", "docs"), { recursive: true });
    writeFileSync(join(dir, "secret.md"), "outside");
    writeFileSync(join(dir, "repo", "AGENTS.md"), "Run `npm test`. See `docs/gone.md`.\n");
    writeFileSync(join(dir, "repo", "docs", "a.md"), "x");
    symlinkSync("../secret.md", join(dir, "repo", "GEMINI.md"));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("does not follow a link out of the folder", async () => {
    const snapshot = await collect(await localSource(join(dir, "repo")));
    assert.ok(![...snapshot.files.values()].includes("outside"));
  });
  it("does not run a command from the repository's git config", () => {
    const evil = join(dir, "evil");
    mkdirSync(evil);
    execFileSync("git", ["init", "-q", evil]);
    writeFileSync(join(evil, "AGENTS.md"), "x");
    writeFileSync(join(evil, "hook.sh"), `#!/bin/sh\ntouch "${join(dir, "ran")}"\n`, { mode: 0o755 });
    execFileSync("git", ["-C", evil, "config", "core.fsmonitor", join(evil, "hook.sh")]);
    assert.equal(cli(evil).code, 0);
    assert.equal(existsSync(join(dir, "ran")), false);
  });
  it("skips a pipe, and a file deleted from the working tree", async () => {
    const odd = join(dir, "odd");
    mkdirSync(join(odd, "src"), { recursive: true });
    execFileSync("mkfifo", [join(odd, "AGENTS.md")]);
    assert.equal(cli(odd).code, 0);
    // An import can name a pipe directly, or a link to one.
    const imported = join(dir, "imported");
    mkdirSync(imported);
    execFileSync("mkfifo", [join(imported, "instructions")]);
    symlinkSync("instructions", join(imported, "linked.md"));
    writeFileSync(join(imported, "CLAUDE.md"), "@instructions\n@linked.md\n");
    assert.equal(cli(imported).code, 0);
    // A link without an extension keeps the folder of its target, so imports inside it resolve there.
    const alias = join(dir, "alias");
    mkdirSync(join(alias, "instructions"), { recursive: true });
    writeFileSync(join(alias, "CLAUDE.md"), "@shared\n");
    symlinkSync("instructions/shared", join(alias, "shared"));
    writeFileSync(join(alias, "instructions", "shared"), "@extra.md\n");
    writeFileSync(join(alias, "instructions", "extra.md"), "x\n");
    assert.ok((await collect(await localSource(alias))).files.has("instructions/extra.md"));
    const repo = join(dir, "deleted");
    mkdirSync(join(repo, "src"), { recursive: true });
    execFileSync("git", ["init", "-q", repo]);
    writeFileSync(join(repo, "src", "a.ts"), "");
    writeFileSync(join(repo, "src", "b.ts"), "");
    execFileSync("git", ["-C", repo, "add", "."]);
    rmSync(join(repo, "src", "a.ts"));
    assert.deepEqual((await localSource(repo)).paths, ["src/b.ts"]);
  });
  it("stops the runner from acting on text it quotes", () => {
    const evil = join(dir, "inject");
    mkdirSync(join(evil, "::error title=pwn::x"), { recursive: true });
    writeFileSync(join(evil, "AGENTS.md"), "##[error]hi [x](docs/gone.md)\n");
    writeFileSync(join(evil, "::error title=pwn::x", "AGENTS.md"), "[x](docs/gone.md)\n");
    const lines = cli(evil, "--format", "github").out.split("\n");
    const from = lines.findIndex((l) => l.startsWith("::stop-commands::"));
    const token = lines[from]?.split("::")[2];
    const to = lines.indexOf(`::${token}::`);
    assert.ok(from !== -1 && to > from && (token?.length ?? 0) > 20);
    for (const [i, line] of lines.entries()) if ((i < from || i > to) && line.trim()) assert.match(line, /^::(error|warning) (file=[^:]*|title=)/);
  });
  it("uses exit codes a pipeline can rely on", () => {
    const repo = join(dir, "repo");
    assert.equal(cli(repo).code, 0);
    assert.equal(cli(repo, "--min", "90").code, 1);
    assert.equal(cli(join(dir, "nowhere")).code, 2);
    assert.equal(cli(repo, "--min", "lots").code, 2);
    assert.equal(cli(repo, "--agent", "gpt").code, 2);
    assert.equal(cli(repo, "--nope").code, 2);
  });
  it("prints JSON that parses", () => {
    const report = JSON.parse(cli(join(dir, "repo"), "--format", "json").out) as { findings: { file: string; line: number }[] };
    assert.ok(report.findings.some((f) => f.file === "AGENTS.md" && f.line === 1));
  });
});

describe("reports", () => {
  const nasty = "`npm run a\u001b[31m` and [x](docs/%0A::error::pwned.md) and `docs/a|b.md`\n";
  it("cannot be used to control a terminal, a table or a workflow", async () => {
    const report = await gradeFiles({ "AGENTS.md": nasty, "docs/x.md": "", "package.json": "{}" });
    assert.ok(!toText(report).includes("\u001b"));
    for (const line of toAnnotations(report).split("\n")) assert.match(line, /^::(error|warning) /);
    assert.ok(toMarkdown(report).startsWith("## harness-grade"));
  });
});
