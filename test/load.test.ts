import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simulateLoad, type AgentId } from "../src/index.ts";
import { repo } from "./helpers.ts";

const loads = async (files: Record<string, string>, id: AgentId) => simulateLoad(await repo(files), id);
const names = (load: Awaited<ReturnType<typeof loads>>) => load.loaded.map((f) => f.path);

describe("Claude Code", () => {
  it("reads AGENTS.md when there is no CLAUDE.md", async () => {
    assert.deepEqual(names(await loads({ "AGENTS.md": "a" }, "claude")), ["AGENTS.md"]);
  });
  it("misses AGENTS.md when a CLAUDE.md does not import it", async () => {
    const load = await loads({ "AGENTS.md": "a", "CLAUDE.md": "Read AGENTS.md first." }, "claude");
    assert.deepEqual(names(load), ["CLAUDE.md"]);
    assert.equal(load.skipped[0]?.path, "AGENTS.md");
  });
  it("follows imports four hops and stops at loops", async () => {
    const files = { "CLAUDE.md": "@a.md", "a.md": "@b.md", "b.md": "@c.md\n@a.md", "c.md": "@d.md", "d.md": "@e.md", "e.md": "too deep" };
    assert.deepEqual(names(await loads(files, "claude")), ["CLAUDE.md", "a.md", "b.md", "c.md", "d.md"]);
  });
  it("counts CLAUDE.local.md as a CLAUDE.md, and gives advice that works", async () => {
    assert.deepEqual(names(await loads({ "AGENTS.md": "a", "CLAUDE.local.md": "b" }, "claude")), ["CLAUDE.local.md"]);
    const nested = await loads({ "AGENTS.md": "a", ".claude/CLAUDE.md": "b" }, "claude");
    assert.match(nested.skipped[0]?.fix ?? "", /@\.\.\/AGENTS\.md/);
    assert.deepEqual(names(await loads({ "AGENTS.md": "a", ".claude/CLAUDE.md": "@../AGENTS.md" }, "claude")), [".claude/CLAUDE.md", "AGENTS.md"]);
  });
  it("is not confused by three backticks on one line", async () => {
    assert.deepEqual(names(await loads({ "CLAUDE.md": "```npm test```\n@AGENTS.md", "AGENTS.md": "a" }, "claude")), ["CLAUDE.md", "AGENTS.md"]);
  });
  it("ignores an import inside code", async () => {
    assert.deepEqual(names(await loads({ "CLAUDE.md": "Use `@AGENTS.md`.\n```\n@AGENTS.md\n```", "AGENTS.md": "a" }, "claude")), ["CLAUDE.md"]);
  });
  it("reads a symlinked CLAUDE.md once", async () => {
    const load = await loads({ "AGENTS.md": "a", "CLAUDE.md": "-> AGENTS.md" }, "claude");
    assert.deepEqual(names(load), ["CLAUDE.md"]);
    assert.deepEqual(load.skipped, []);
  });
  it("follows the imports of a file that CLAUDE.md links to", async () => {
    const load = await loads({ "CLAUDE.md": "-> instructions/shared.md", "instructions/shared.md": "@extra.md", "instructions/extra.md": "x" }, "claude");
    assert.deepEqual(names(load), ["CLAUDE.md", "instructions/extra.md"]);
  });
  it("keeps path-scoped rules for later", async () => {
    const load = await loads({ "CLAUDE.md": "a", ".claude/rules/api.md": "---\npaths:\n  - src/**\n---\nb", ".claude/rules/all.md": "c" }, "claude");
    assert.deepEqual(names(load), ["CLAUDE.md", ".claude/rules/all.md"]);
    assert.deepEqual(load.onDemand, [".claude/rules/api.md"]);
  });
});

describe("Codex", () => {
  it("prefers the override file and does not read CLAUDE.md", async () => {
    assert.deepEqual(names(await loads({ "AGENTS.override.md": "a", "AGENTS.md": "b", "CLAUDE.md": "c" }, "codex")), ["AGENTS.override.md"]);
    assert.deepEqual(names(await loads({ "CLAUDE.md": "c" }, "codex")), []);
  });
  it("cuts the file at 32 KiB and says where", async () => {
    const line = `${"x".repeat(1023)}\n`;
    const whole = await loads({ "AGENTS.md": line.repeat(32) }, "codex");
    assert.deepEqual(whole.skipped, []);
    const cut = await loads({ "AGENTS.md": line.repeat(40) }, "codex");
    assert.equal(cut.loaded[0]?.keptBytes, 32_768);
    assert.equal(cut.skipped[0]?.fromLine, 33);
  });
  it("counts bytes, not characters", async () => {
    assert.equal((await loads({ "AGENTS.md": "é".repeat(20_000) }, "codex")).skipped.length, 1);
  });
});

describe("Antigravity", () => {
  it("loads AGENTS.md and GEMINI.md together, and not CLAUDE.md", async () => {
    assert.deepEqual(names(await loads({ "AGENTS.md": "a", "GEMINI.md": "b", "CLAUDE.md": "c" }, "antigravity")), ["AGENTS.md", "GEMINI.md"]);
    assert.equal((await loads({ "CLAUDE.md": "c" }, "antigravity")).skipped[0]?.path, "CLAUDE.md");
  });
  it("drops a rule file without a valid trigger", async () => {
    const load = await loads({
      "AGENTS.md": "a", ".agents/rules/on.md": "---\ntrigger: always_on\n---\nb", ".agents/rules/ts.md": "---\ntrigger: glob\nglobs: '*.ts'\n---\nc",
      ".agents/rules/bare.md": "d", ".agents/rules/typo.md": "---\ntrigger: always\n---\ne",
    }, "antigravity");
    assert.deepEqual(names(load), ["AGENTS.md", ".agents/rules/on.md"]);
    assert.deepEqual(load.onDemand, [".agents/rules/ts.md"]);
    assert.deepEqual(load.skipped.map((s) => s.path), [".agents/rules/bare.md", ".agents/rules/typo.md"]);
  });
  it("cuts a file at 24,000 bytes, includes counted", async () => {
    assert.equal((await loads({ "AGENTS.md": "x".repeat(24_000) }, "antigravity")).skipped.length, 0);
    assert.equal((await loads({ "AGENTS.md": "x".repeat(24_001) }, "antigravity")).skipped.length, 1);
    assert.equal((await loads({ "AGENTS.md": `@[more](more.md)\n${"x".repeat(20_000)}`, "more.md": "y".repeat(5_000) }, "antigravity")).skipped.length, 1);
  });
  it("never counts more than the limit as kept", async () => {
    assert.equal((await loads({ "AGENTS.md": `@[more](more.md)\n${"x".repeat(20_000)}`, "more.md": "y".repeat(20_000) }, "antigravity")).bytes, 24_000);
  });
  it("cuts in the order the includes expand", async () => {
    const pad = `${"x".repeat(99)}\n`;
    const early = await loads({ "AGENTS.md": `@[rules](rules.md)\n${pad.repeat(190)}last line\n`, "rules.md": pad.repeat(72) }, "antigravity");
    const [parent, rules] = early.loaded;
    assert.equal(rules?.keptBytes, 7200, "an early include is kept whole");
    assert.equal(parent?.keptLines, 168, "and pushes the end of its parent out");
    assert.equal(early.skipped[0]?.fromLine, 169);
    assert.equal(early.bytes, 24_000);
    const late = await loads({ "AGENTS.md": `${pad.repeat(190)}@[rules](rules.md)\n`, "rules.md": pad.repeat(72) }, "antigravity");
    assert.equal(late.loaded[0]?.keptLines, 191);
    assert.equal(late.skipped[0]?.fromLine, undefined);
    assert.ok((late.loaded[1]?.keptBytes ?? 0) < 7200);
  });
  it("keeps the longer copy when two files include the same one", async () => {
    const load = await loads({ "AGENTS.md": `${"x".repeat(24_500)}\n@[shared](shared.md)\n`, "GEMINI.md": "@[shared](shared.md)\n", "shared.md": "Run it.\n" }, "antigravity");
    assert.equal(load.loaded.find((f) => f.path === "shared.md")?.keptBytes, 8);
  });
  it("stays fast on a file that is nothing but includes", async () => {
    const started = Date.now();
    await loads({ "AGENTS.md": "@[a](a.md)\n".repeat(40_000), "a.md": "y".repeat(400_000) }, "antigravity");
    assert.ok(Date.now() - started < 3_000);
  });
  it("does not treat a bare @path as an include", async () => {
    assert.deepEqual(names(await loads({ "GEMINI.md": "@docs/a.md", "docs/a.md": "a" }, "antigravity")), ["GEMINI.md"]);
  });
});
