import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AGENT_IDS, agreement, grade, WEIGHTS } from "../src/index.ts";
import { truthShare } from "../src/grade.ts";
import { agent, GOOD, gradeFiles, repo } from "./helpers.ts";

describe("grade", () => {
  it("has weights that add up to 100", () => {
    assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 100);
  });

  it("gives a small, true and enforced setup full marks for every agent", async () => {
    const report = await gradeFiles(GOOD);
    assert.deepEqual(report.findings, []);
    assert.deepEqual(report.agents.map((a) => a.score), [100, 100, 100]);
  });

  it("does not reward the vocabulary of a good file", async () => {
    // The first version of this tool gave this exact shape 80 points, a B+.
    const stuffed = [
      "# AGENTS.md", "## Map", "## Verify", "## Safety",
      "Always run `npm test`, `npm run lint`, `npm run typecheck` before a pull request.",
      "Done when acceptance criteria pass. Never commit secrets. Ask first. Use a worktree.",
      "See `docs/a.md` `docs/b.md` `docs/c.md` `docs/d.md` `src/x.ts`.",
    ].join("\n");
    const empty = Object.fromEntries(["docs/z.md", "PLANS.md", "evals/x", ".github/workflows/empty.yml"].map((p) => [p, ""]));
    const report = await gradeFiles({ "AGENTS.md": stuffed, ...empty });
    assert.ok(report.score < 40, `scored ${report.score}`);
    assert.equal(report.letter, "F");
  });

  it("does not reward a short file that says nothing", async () => {
    const report = await gradeFiles({ "AGENTS.md": "This is a great project. Write clean code." });
    assert.ok(report.score <= 25, `scored ${report.score}`);
    assert.ok(report.findings.some((f) => f.title.startsWith("Nothing in these instructions can be checked")));
  });

  it("scores a repository with no instructions zero", async () => {
    const report = await gradeFiles({ "README.md": "# Hi", "package.json": GOOD["package.json"] ?? "" });
    assert.equal(report.score, 0);
  });

  it("leaves out an agent that is not set up, unless it was asked for", async () => {
    const files = { ...GOOD, "CLAUDE.md": GOOD["AGENTS.md"] ?? "" };
    delete (files as Record<string, string>)["AGENTS.md"];
    assert.equal((await gradeFiles(files)).score, 100);
    assert.equal((await gradeFiles(files, ["claude", "codex"])).score, 50);
  });

  it("is deterministic", async () => {
    const snapshot = await repo(GOOD);
    assert.equal(JSON.stringify(grade(snapshot)), JSON.stringify(grade(snapshot)));
  });

  it("takes points for size only past 200 lines, and reaches zero at 600", async () => {
    const at = async (lines: number) => {
      const report = await gradeFiles({ ...GOOD, "AGENTS.md": `${GOOD["AGENTS.md"]}${"- one more rule\n".repeat(lines - 6)}`, "CLAUDE.md": "" });
      return agent(report, "codex").checks.find((c) => c.id === "lean.size")?.earned;
    };
    assert.equal(await at(200), 1);
    assert.equal(await at(400), 0.5);
    assert.equal(await at(650), 0);
  });

  it("grades each agent only on the lines it gets", async () => {
    const tail = "Run `npm test` and `npm run lint`. Never edit `migrations/`. See [gone](docs/gone.md).";
    const report = await gradeFiles({ ...GOOD, "AGENTS.md": `${`${"x".repeat(1023)}\n`.repeat(32)}${tail}\n` });
    const earned = (id: "claude" | "codex", check: string) => agent(report, id).checks.find((c) => c.id === check)?.earned;
    for (const check of ["verified.test", "verified.static", "guarded.stated"]) {
      assert.equal(earned("codex", check), 0, check);
      assert.equal(earned("claude", check), 1, check);
    }
    // The dead link is past the limit for Codex, so only the agent that sees it pays for it.
    assert.deepEqual(report.findings.find((f) => f.title.startsWith("docs/gone.md"))?.agents, ["claude"]);
    const long = await gradeFiles({ ...GOOD, "AGENTS.md": `${GOOD["AGENTS.md"]}${"A line of instructions that is long enough to matter.\n".repeat(550)}` });
    assert.ok(agent(long, "antigravity").score <= agent(long, "claude").score, "being cut off never raises a score");
    const codexOnly = await gradeFiles({ "AGENTS.md": `${`${"x".repeat(1023)}\n`.repeat(32)}${tail}\n` }, ["codex"]);
    assert.ok(codexOnly.elsewhere.some((f) => f.title.startsWith("docs/gone.md")), "a break nobody loads is still shown");
  });

  it("checks an imported file whatever its name, but not data files", async () => {
    const report = await gradeFiles({ ...GOOD, "CLAUDE.md": "@instructions\n@package.json\n", "AGENTS.md": "", instructions: "Run `npm test` and `npm run lint`. See [gone](docs/gone.md).\n" }, ["claude"]);
    const earned = (check: string) => agent(report, "claude").checks.find((c) => c.id === check)?.earned;
    assert.deepEqual([earned("verified.test"), earned("verified.static")], [1, 1]);
    assert.deepEqual(report.findings.filter((f) => f.check.startsWith("true.")).map((f) => f.file), ["instructions"]);
  });

  it("does not take installing a test tool for running the tests", async () => {
    const credit = async (text: string) => {
      const report = await gradeFiles({ ...GOOD, "CLAUDE.md": "", "AGENTS.md": `See \`src/parser/index.ts\`.\n\n\`\`\`sh\n${text}\n\`\`\`\n` }, ["codex"]);
      return ["verified.test", "verified.static"].map((id) => agent(report, "codex").checks.find((c) => c.id === id)?.earned);
    };
    assert.deepEqual(await credit("npm install vitest\nnpm install -D eslint\nnpx playwright install\nuv add pytest ruff\npre-commit install"), [0, 0]);
    assert.deepEqual(await credit("npm run --if-present test:all\nnpm run --if-present typecheck\npytest --version\neslint --help"), [0, 0]);
    assert.deepEqual(await credit("npm run --if-present test\nnpm run --if-present lint"), [1, 1]);
    assert.deepEqual(await credit("npm run test\nuv run ruff check"), [1, 1]);
  });

  it("says first whether every agent gets the same instructions", async () => {
    assert.deepEqual(agreement(await gradeFiles(GOOD)), { same: true, text: "Every agent gets the full instructions." });
    assert.equal(agreement(await gradeFiles({ "AGENTS.md": "a", "CLAUDE.md": "b" })).text, "Claude Code does not see AGENTS.md.");
    assert.equal(agreement(await gradeFiles({ "CLAUDE.md": "b" })).text, "Codex and Antigravity get nothing.");
    assert.equal(agreement(await gradeFiles({ "AGENTS.md": "a line\n".repeat(4_000) })).text, "Antigravity loses the end of AGENTS.md.");
  });

  it("notices text that is loaded twice", async () => {
    const report = await gradeFiles({ ...GOOD, "CLAUDE.md": `${GOOD["AGENTS.md"]}\nOne extra line.`, ".claude/rules/copy.md": GOOD["AGENTS.md"] ?? "" });
    assert.ok(report.findings.some((f) => f.check === "lean.repeats"));
  });

  it("knows a CI file without tests from one that runs them", async () => {
    const share = async (yaml: string) => agent(await gradeFiles({ ...GOOD, ".github/workflows/ci.yml": yaml }), "codex").checks.find((c) => c.id === "verified.ci")?.earned;
    assert.equal(await share("steps:\n  - run: pnpm test:unit\n"), 1);
    assert.equal(await share("steps:\n  - run: |\n      npm ci\n      npm test\n"), 1);
    assert.equal(await share("jobs:\n  test:\n    name: run tests\n    steps:\n      - run: echo test\n"), 0.4);
    assert.equal(await share("steps:\n  - run: npx playwright install --with-deps\n  - run: pip install pytest\n"), 0.4);
    assert.equal(await share("steps:\n  - run: pip install pytest && pytest\n"), 1);
    for (const step of ["cd tests && npm ci", "mkdir -p test-results", "test -f package.json", "sudo rm -rf tests", "if [ -d tests ]; then ls tests; fi", "git diff --exit-code tests"]) {
      assert.equal(await share(`steps:\n  - run: ${step}\n`), 0.4, step);
    }
    for (const step of ["cd app && npm test", "CI=1 npm test", "if true; then make test; fi", "./scripts/test.sh", "docker compose run tests"]) {
      assert.equal(await share(`steps:\n  - run: ${step}\n`), 1, step);
    }
    assert.equal(await share('steps:\n  - run: "echo tests"\n'), 0.4);
    assert.equal(await share("steps:\n  - run: 'cd tests'\n"), 0.4);
    assert.equal(await share('steps:\n  - run: "npm test"\n'), 1);
    assert.equal(await share("name: test\nsteps:\n  - run: echo hi\n"), 0.4);
  });

  it("keeps the truth share between 0 and 1 and never lets a break go free", () => {
    assert.equal(truthShare(0, 10), 1);
    assert.equal(truthShare(1, 1000), 0.85);
    assert.equal(truthShare(10, 10), 0);
  });

  it("survives hostile file names and contents", async () => {
    const report = await gradeFiles({
      ...GOOD, "__proto__": "x", "constructor/AGENTS.md": "`npm run __proto__`", "package.json": '{"scripts":{"__proto__":"x","test":"x","lint":"x"}}',
      "docs/AGENTS.md": `${"`".repeat(5000)}[${"[".repeat(5000)}](${"(".repeat(5000)}`,
    });
    assert.equal(report.agents.length, AGENT_IDS.length);
  });

  it("stays fast on text built to be slow", async () => {
    const started = performance.now();
    await gradeFiles({ ...GOOD, "docs/AGENTS.md": `${"`a ".repeat(60_000)}\n${"[a](".repeat(20_000)}\n${"<!-- ".repeat(20_000)}\n${"in a-".repeat(30_000)}` });
    assert.ok(performance.now() - started < 3000);
  });

  it("stays fast on many commands and on one endless line", async () => {
    const started = performance.now();
    const many = `\`\`\`bash\n${Array.from({ length: 4000 }, (_, i) => `make t${i}`).join("\n")}\n\`\`\``;
    await gradeFiles({ ...GOOD, Makefile: "a:\n", "docs/AGENTS.md": many, "src/AGENTS.md": `${"a-".repeat(60_000)} \`src/gone.ts\` ${"a-".repeat(60_000)}` });
    assert.ok(performance.now() - started < 3000, `${Math.round(performance.now() - started)} ms`);
  });

  it("does not count empty gestures as limits", async () => {
    const report = await gradeFiles({ ...GOOD, "AGENTS.md": "Run `npm test`. Don't worry.", CODEOWNERS: "# nobody\n", ".claude/settings.json": "{}" });
    const checks = agent(report, "codex").checks;
    assert.equal(checks.find((c) => c.id === "guarded.stated")?.earned, 0);
    assert.equal(checks.find((c) => c.id === "guarded.enforced")?.earned, 0);
  });
});
