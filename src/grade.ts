import { followLink, isInstruction, textOf } from "./collect.ts";
import { simulateLoad } from "./load.ts";
import { scan } from "./markdown.ts";
import { checkFile, ground, isSetup, type FileRefs, type Ref } from "./refs.ts";
import {
  AGENT_IDS, type AgentId, type AgentLoad, type AgentReport, type CheckId, type CheckResult,
  type DimensionId, type Finding, type Report, type Snapshot,
} from "./types.ts";

export const VERSION = "0.2.0";
export const RUBRIC_VERSION = 2;

export const DIMENSIONS: Record<DimensionId, { label: string; asks: string }> = {
  loads: { label: "Loads", asks: "Does the agent get the instructions at all?" },
  true: { label: "True", asks: "Do the paths and commands it names exist?" },
  lean: { label: "Lean", asks: "How much context does it cost on every run?" },
  verified: { label: "Verifiable", asks: "Can the agent prove its own work?" },
  guarded: { label: "Guarded", asks: "Are limits written down, and enforced by more than text?" },
};

/** Points per check. They add up to 100. */
export const WEIGHTS: Record<CheckId, number> = {
  "loads.entry": 10,
  "loads.shared": 5,
  "loads.whole": 5,
  "true.paths": 15,
  "true.commands": 15,
  "lean.size": 10,
  "lean.repeats": 5,
  "verified.test": 10,
  "verified.static": 5,
  "verified.ci": 10,
  "guarded.stated": 5,
  "guarded.enforced": 5,
};

export const CHECK_LABELS: Record<CheckId, string> = {
  "loads.entry": "Has an entry file this agent reads",
  "loads.shared": "Shared instructions reach this agent",
  "loads.whole": "Nothing is cut off or dropped",
  "true.paths": "Paths it names exist",
  "true.commands": "Commands it names exist",
  "lean.size": "Stays small enough to load every time",
  "lean.repeats": "Does not repeat itself across files",
  "verified.test": "Gives a test command that exists",
  "verified.static": "Gives a lint or type check command",
  "verified.ci": "CI runs the tests too",
  "guarded.stated": "States what not to do",
  "guarded.enforced": "Backs a limit with a hook or permission rule",
};

const FULL_LINES = 200;
const ZERO_LINES = 600;
const EXCERPT = 140;

const dimensionOf = (id: CheckId) => id.split(".")[0] as DimensionId;
const clamp = (n: number) => Math.min(1, Math.max(0, n));

export function letterOf(score: number): string {
  const steps: [number, string][] = [[93, "A"], [90, "A-"], [87, "B+"], [83, "B"], [80, "B-"], [77, "C+"], [73, "C"], [70, "C-"], [60, "D"]];
  return steps.find(([min]) => score >= min)?.[1] ?? "F";
}

/**
 * Turns broken references into a share of points. One wrong path in four is worse than one in sixty,
 * and any broken reference costs at least 15%.
 */
export function truthShare(broken: number, checked: number): number {
  if (!broken) return 1;
  return clamp(Math.min(0.85, 1 - (3 * broken) / checked));
}

const TEST_IN_CI = /(^|[\s"':/-])(tests?|pytest|vitest|jest|nextest|rspec|tox|nox|playwright|ctest|verify|e2e)(?=$|[\s"':/.-])/im;
const LIMIT = /\b(never|do not|don['’]t (?!worry|hesitate|forget|need|have to)|must not|may not|ask (first|before)|without (explicit |the owner['’]s )?(approval|permission|asking)|off[- ]limits|forbidden|prohibited)\b/i;

type Context = {
  snapshot: Snapshot;
  refs: Map<string, FileRefs>;
  excerpt(file: string, line: number): string;
  ci: CheckResult;
  enforced: CheckResult;
};

/** The commands and actions a workflow runs. Names and job ids are left out, so a job called "test" is not a test. */
function steps(path: string, text: string): string[] {
  const out: string[] = [];
  let block = -1;
  for (const line of text.split("\n")) {
    const indent = line.search(/\S/);
    if (indent === -1 || line.trimStart().startsWith("#")) continue;
    if (block !== -1 && indent > block) {
      out.push(line);
      continue;
    }
    block = -1;
    const key = /^\s*(?:-\s+)?(run|uses|script|before_script|command):\s*(.*)$/.exec(line);
    if (!key) continue;
    if (/^[|>]?[-+]?\s*$/.test(key[2] ?? "")) block = line.indexOf(key[1] ?? "");
    else out.push((key[2] ?? "").replace(/^(["'])(.*)\1\s*$/, "$2")); // A YAML value may be quoted.
  }
  // In GitLab and CircleCI, a list under `script:` can sit at the same depth as its key.
  if (!path.startsWith(".github/")) for (const m of text.matchAll(/^\s*-\s+(?![\w-]+:)(.+)$/gm)) if (m[1]) out.push(m[1]);
  return out.filter((step) => !/^\s*-?\s*echo\b[^&|;]*$/.test(step));
}

/** Moving into a tests folder, checking for a file or installing a test tool is not a test run. */
const NOT_A_RUN = /^(cd|pushd|mkdir|cp|mv|rm|ls|cat|echo|printf|touch|chmod|chown|export|source|\.|find|grep|git|curl|wget|tar|unzip|test|\[+)$/;

function runsTests(step: string): boolean {
  return step.split(/&&|\|\||[;|]/).some((part) => {
    const words = part.trim().split(/\s+/);
    while (/^(-|sudo|if|then|else|do|!|time|[A-Z_][A-Z0-9_]*=.*)$/.test(words[0] ?? "")) words.shift();
    return TEST_IN_CI.test(words.join(" ")) && !NOT_A_RUN.test(words[0] ?? "") && !isSetup(words);
  });
}

function ciCheck(snapshot: Snapshot): CheckResult {
  const flows = [...snapshot.files].filter(([p]) => /^\.github\/workflows\/|^\.gitlab-ci\.yml$|^\.circleci\//.test(p));
  if (!flows.length) {
    const unread = snapshot.paths.some((p) => /^\.buildkite\/|^Jenkinsfile$|^azure-pipelines/.test(p));
    if (unread) return { id: "verified.ci", earned: null, note: "CI is defined in a system this tool does not read.", findings: [] };
    return {
      id: "verified.ci", earned: 0, note: "No CI configuration.",
      findings: [{ check: "verified.ci", level: "fail", title: "Nothing checks the agent's work after it says it is done", fix: "Add a CI workflow that runs the same test command the instructions name.", source: "openai-harness" }],
    };
  }
  const hit = flows.find(([path, text]) => steps(path, text).some(runsTests));
  if (hit) return { id: "verified.ci", earned: 1, note: `${hit[0]} runs tests.`, findings: [] };
  return {
    id: "verified.ci", earned: 0.4, note: "CI exists, but no test step was found in it.",
    findings: [{ check: "verified.ci", level: "warn", title: "CI does not seem to run the tests", file: flows[0]?.[0] ?? "", fix: "Add the test command to a workflow that runs on every pull request.", source: "openai-harness" }],
  };
}

function enforcedCheck(snapshot: Snapshot): CheckResult {
  const found: string[] = [];
  const settings = textOf(snapshot, ".claude/settings.json");
  if (settings) {
    try {
      const parsed = JSON.parse(settings) as { permissions?: { deny?: unknown[]; ask?: unknown[] }; hooks?: Record<string, unknown> };
      if (parsed.permissions?.deny?.length || parsed.permissions?.ask?.length) found.push("permission rules in .claude/settings.json");
      if (parsed.hooks && Object.keys(parsed.hooks).length) found.push("hooks in .claude/settings.json");
    } catch {
      // Not valid JSON, so Claude Code would not apply it either.
    }
  }
  for (const [test, label] of [
    [/^\.pre-commit-config\.yaml$/, "pre-commit"], [/^\.?lefthook\.ya?ml$/, "Lefthook"], [/^\.husky\/[^_.]/, "Husky hooks"],
    [/^\.codex\/(rules\/|hooks\.json$)/, "Codex rules or hooks"], [/^\.agents\/hooks\.json$/, "Antigravity hooks"],
  ] as const) if (snapshot.paths.some((p) => test.test(p))) found.push(label);
  if ([...snapshot.files].some(([p, text]) => p.endsWith("CODEOWNERS") && /^\s*[^#\s]+\s+\S*@/m.test(text))) found.push("CODEOWNERS");
  if (found.length) return { id: "guarded.enforced", earned: 1, note: `Found ${found.join(", ")}.`, findings: [] };
  return {
    id: "guarded.enforced", earned: 0, note: "Every limit here is only text.",
    findings: [{ check: "guarded.enforced", level: "warn", title: "Limits are only written down", fix: "Back the most important one with a permission rule, a hook or a pre-commit check.", source: "claude-settings" }],
  };
}

function truth(id: "true.paths" | "true.commands", all: Ref[], ctx: Context): CheckResult {
  const checked = all.filter((r) => r.status === "ok" || r.status === "broken");
  const broken = checked.filter((r) => r.status === "broken");
  const noun = id === "true.paths" ? "path" : "command";
  if (!checked.length) return { id, earned: null, note: `No ${noun} that could be checked.`, findings: [] };
  return {
    id,
    earned: truthShare(broken.length, checked.length),
    note: `${checked.length - broken.length} of ${checked.length} ${noun}s exist.`,
    findings: broken.map((r) => ({
      check: id, level: "fail", title: `${r.text}: ${r.why ?? "not found"}`, file: r.file, line: r.line, excerpt: ctx.excerpt(r.file, r.line),
      fix: r.now ? `Change it to ${r.now}.` : noun === "path" ? "Point it at the current location, or delete the line." : "Name a command that exists, or delete the line.",
      source: "openai-harness",
    })),
  };
}

function gradeAgent(agent: AgentId, ctx: Context): AgentReport {
  const load: AgentLoad = simulateLoad(ctx.snapshot, agent);
  // A symlinked CLAUDE.md is the same file as its target, so findings name the target.
  const files = load.loaded.map((f) => followLink(ctx.snapshot, f.path));
  const checks: CheckResult[] = [];
  const add = (id: CheckId, earned: number | null, note: string, findings: Omit<Finding, "check">[] = []) =>
    checks.push({ id, earned, note, findings: findings.map((f) => ({ check: id, ...f })) });

  if (!files.length) {
    const near = load.skipped[0];
    add("loads.entry", 0, "Nothing loads.", [{
      level: "fail", title: near ? near.reason : "No instruction file for this agent", ...(near ? { file: near.path } : {}),
      fix: near?.fix ?? "Add an AGENTS.md with the test command and the few rules that are specific to this repository.", source: near?.source ?? "codex-agents-md",
    }]);
    for (const id of Object.keys(WEIGHTS) as CheckId[]) if (id !== "loads.entry") checks.push({ id, earned: 0, note: "Nothing loads.", findings: [] });
    return total(agent, load, checks);
  }

  add("loads.entry", 1, `Reads ${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}.`);
  const missed = load.skipped.filter((s) => /^(\.claude\/|\.agents\/)?(AGENTS|CLAUDE)\.md$/.test(s.path) && s.fromLine === undefined && !files.includes(s.path));
  add("loads.shared", missed.length ? 0 : 1, missed.length ? `Does not see ${missed.map((s) => s.path).join(", ")}.` : "Nothing at the root is hidden from it.",
    missed.map((s) => ({ level: "fail", title: s.reason, file: s.path, fix: s.fix, source: s.source })));
  const cut = load.skipped.filter((s) => !missed.includes(s));
  add("loads.whole", cut.length ? 0 : 1, cut.length ? cut.map((s) => s.reason).join(" ") : "Everything it reads arrives whole.",
    cut.map((s) => ({
      level: "fail", title: s.reason, file: s.path, ...(s.fromLine ? { line: s.fromLine, excerpt: ctx.excerpt(s.path, s.fromLine) } : {}), fix: s.fix, source: s.source,
    })));

  // An agent is graded only on the lines it gets, so text past its limit neither helps nor hurts.
  const seen = load.loaded.map((f) => ({ file: followLink(ctx.snapshot, f.path), kept: f.keptLines }));
  const refs = seen.flatMap(({ file, kept }) => {
    const all = ctx.refs.get(file);
    return all ? [{ paths: all.paths.filter((r) => r.line <= kept), commands: all.commands.filter((r) => r.line <= kept) }] : [];
  });
  const paths = truth("true.paths", refs.flatMap((r) => r.paths), ctx);
  const commands = truth("true.commands", refs.flatMap((r) => r.commands), ctx);
  const checkable = paths.earned !== null || commands.earned !== null;
  if (!checkable) {
    for (const check of [paths, commands]) check.earned = 0;
    paths.findings.push({ check: "true.paths", level: "fail", title: "Nothing in these instructions can be checked against the repository", ...(files[0] ? { file: files[0] } : {}), fix: "Name the real commands and the few paths an agent would not find by itself.", source: "eth-agents-md" });
  }
  checks.push(paths, commands);

  // Being short earns nothing unless the file says something that turned out to be true.
  const useful = clamp(Math.max(paths.earned ?? 0, commands.earned ?? 0) * 2);
  const size = clamp((ZERO_LINES - load.lines) / (ZERO_LINES - FULL_LINES));
  add("lean.size", useful * size, `${load.lines} lines and about ${tokens(load.bytes)} tokens before any work starts.`,
    load.lines > FULL_LINES ? [{ level: size < 0.5 ? "fail" : "warn", title: `${load.lines} lines load on every run`, ...(files[0] ? { file: files[0] } : {}), fix: `Aim for under ${FULL_LINES}. Move detail to linked docs, path-scoped rules or skills.`, source: "claude-memory" }] : []);
  checks.push(repeats(load, ctx, useful));

  const known = refs.flatMap((r) => r.commands).filter((c) => c.status !== "broken" && c.status !== "suspect");
  const test = known.find((c) => c.tests);
  const check = known.find((c) => c.checks && c !== test) ?? known.find((c) => c.checks);
  add("verified.test", test ? 1 : 0, test ? `Names ${test.text}.` : "No working test command.",
    test ? [] : [{ level: "fail", title: "No test command that exists in the repository", ...(files[0] ? { file: files[0] } : {}), fix: "Give the exact command, in backticks or a code block.", source: "eth-agents-md" }]);
  add("verified.static", check ? 1 : 0, check ? `Names ${check.text}.` : "No lint or type check command.",
    check ? [] : [{ level: "warn", title: "No lint or type check command", ...(files[0] ? { file: files[0] } : {}), fix: "Name it if the repository has one. It is the cheapest check an agent can run.", source: "openai-harness" }]);
  checks.push(ctx.ci);

  const limit = seen.flatMap(({ file, kept }) => scan(textOf(ctx.snapshot, file) ?? "").prose.filter((l) => l.line <= kept && LIMIT.test(l.text)).map((l) => ({ f: file, line: l.line })))[0];
  add("guarded.stated", limit ? 1 : 0, limit ? `First limit is at ${limit.f}:${limit.line}.` : "No line says what the agent must not do.",
    limit ? [] : [{ level: "warn", title: "No limits are written down", ...(files[0] ? { file: files[0] } : {}), fix: "State the two or three things an agent must never do here.", source: "eth-agents-md" }]);
  checks.push(ctx.enforced);
  return total(agent, load, checks);
}

function repeats(load: AgentLoad, ctx: Context, useful: number): CheckResult {
  const id = "lean.repeats";
  if (load.loaded.length < 2) return { id, earned: null, note: "Only one file loads.", findings: [] };
  const seen = new Map<string, string>();
  let all = 0;
  let twice = 0;
  let where: { file: string; line: number; first: string } | undefined;
  for (const file of load.loaded) {
    for (const { line, text } of scan(textOf(ctx.snapshot, file.path) ?? "").prose) {
      if (line > file.keptLines) break;
      const key = text.trim().toLowerCase().replace(/\s+/g, " ");
      if (key.length < 30) continue;
      all++;
      const first = seen.get(key);
      if (first && first !== file.path) {
        twice++;
        where ??= { file: file.path, line, first };
      } else seen.set(key, file.path);
    }
  }
  const share = all ? twice / all : 0;
  if (share <= 0.1 || !where) return { id, earned: useful, note: "Files that load together do not repeat each other.", findings: [] };
  return {
    id, earned: 0, note: `${Math.round(share * 100)}% of the text is loaded twice.`,
    findings: [{
      check: id, level: "warn", title: `${where.file} repeats ${where.first}`, file: where.file, line: where.line, excerpt: ctx.excerpt(where.file, where.line),
      fix: "Keep one copy and import it from the other file.", source: "claude-memory",
    }],
  };
}

/** Rough size in tokens, at four bytes each. An estimate, and labelled as one wherever it is shown. */
export function tokens(bytes: number): string {
  const n = bytes / 4;
  return n < 1000 ? String(Math.round(n / 10) * 10) : `${(n / 1000).toFixed(1)}k`;
}

function total(agent: AgentId, load: AgentLoad, checks: CheckResult[]): AgentReport {
  const sums = new Map<DimensionId, { earned: number; weight: number }>();
  for (const check of checks) {
    if (check.earned === null) continue;
    const sum = sums.get(dimensionOf(check.id)) ?? { earned: 0, weight: 0 };
    sum.earned += check.earned * WEIGHTS[check.id];
    sum.weight += WEIGHTS[check.id];
    sums.set(dimensionOf(check.id), sum);
  }
  let earned = 0;
  let weight = 0;
  for (const sum of sums.values()) {
    earned += sum.earned;
    weight += sum.weight;
  }
  const score = weight ? Math.round((100 * earned) / weight) : 0;
  return { agent, score, letter: letterOf(score), load, dimensions: [...sums].map(([id, sum]) => ({ id, ...sum })), checks };
}

export type GradeOptions = { agents?: readonly AgentId[] };

/** Grades a repository. Pure: the same snapshot always gives the same report. */
export function grade(snapshot: Snapshot, options: GradeOptions = {}): Report {
  const ids = options.agents?.length ? AGENT_IDS.filter((id) => options.agents?.includes(id)) : AGENT_IDS;
  const grounding = ground(snapshot);
  const refs = new Map<string, FileRefs>();
  const cachedLines = new Map<string, string[]>();
  // An import can have any name, so what an agent loads is checked too, unless it is data or a build file.
  const loads = new Set(ids.flatMap((id) => simulateLoad(snapshot, id).loaded.map((f) => followLink(snapshot, f.path))));
  const isProse = (path: string) => /\.(mdc?|txt)$/.test(path) || (loads.has(path) && !/\.(json|ya?ml|toml|lock)$|([Mm]ake|[Jj]ust)file$/.test(path));
  for (const [path, text] of snapshot.files) if (isProse(path)) refs.set(path, checkFile(path, text, grounding));
  const ctx: Context = {
    snapshot,
    refs,
    excerpt(file, line) {
      let lines = cachedLines.get(file);
      if (!lines) cachedLines.set(file, (lines = (textOf(snapshot, file) ?? "").split(/\r?\n/)));
      const text = (lines[line - 1] ?? "").trim();
      return text.length > EXCERPT ? `${text.slice(0, EXCERPT - 1)}…` : text;
    },
    ci: ciCheck(snapshot),
    enforced: enforcedCheck(snapshot),
  };
  const agents = ids.map((id) => gradeAgent(id, ctx));

  const merged = new Map<string, Finding & { agents: AgentId[]; points: number }>();
  for (const report of agents) {
    for (const check of report.checks) {
      const lost = (1 - (check.earned ?? 1)) * WEIGHTS[check.id];
      for (const finding of check.findings) {
        const key = [finding.check, finding.title, finding.file, finding.line].join("\0");
        const before = merged.get(key);
        if (before) before.agents.push(report.agent);
        else merged.set(key, { ...finding, agents: [report.agent], points: lost / check.findings.length });
      }
    }
  }
  const findings = [...merged.values()]
    .sort((a, b) => Number(a.level === "warn") - Number(b.level === "warn") || b.points * b.agents.length - a.points * a.agents.length || (a.file ?? "").localeCompare(b.file ?? "") || (a.line ?? 0) - (b.line ?? 0))
    .map(({ points: _points, ...finding }) => finding);

  /** The last line of each file that at least one agent gets. */
  const scored = new Map<string, number>();
  for (const { load } of agents) for (const f of load.loaded) {
    const file = followLink(snapshot, f.path);
    scored.set(file, Math.max(scored.get(file) ?? 0, f.keptLines));
  }
  const elsewhere: Finding[] = [];
  const counts = { paths: { ok: 0, broken: 0, suspect: 0, unchecked: 0 }, commands: { ok: 0, broken: 0, suspect: 0, unchecked: 0 } };
  for (const [file, found] of refs) {
    if (!scored.has(file) && !isInstruction(file)) continue;
    for (const ref of [...found.paths, ...found.commands]) {
      counts[ref.kind === "path" ? "paths" : "commands"][ref.status]++;
      if (ref.status === "suspect" || (ref.status === "broken" && ref.line > (scored.get(file) ?? 0))) {
        elsewhere.push({ check: ref.kind === "path" ? "true.paths" : "true.commands", level: "warn", title: `${ref.text}: ${ref.why ?? "not found"}`, file, line: ref.line, excerpt: ctx.excerpt(file, ref.line), fix: ref.now ? `Change it to ${ref.now}.` : "Check it. If it is gone, delete the line." });
      }
    }
  }
  // An agent the repository never set up is reported but does not drag the grade down, unless it was asked for.
  const counted = options.agents?.length ? agents : agents.filter((a) => a.load.loaded.length);
  const score = counted.length ? Math.round(counted.reduce((sum, a) => sum + a.score, 0) / counted.length) : 0;
  return {
    tool: { name: "harness-grade", version: VERSION, rubric: RUBRIC_VERSION },
    source: { label: snapshot.label, ...(snapshot.url ? { url: snapshot.url } : {}), ...(snapshot.commit ? { commit: snapshot.commit } : {}) },
    score, letter: letterOf(score), agents, findings, elsewhere, counts,
    limits: snapshot.incomplete ? [snapshot.incomplete] : [],
  };
}
