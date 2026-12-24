/**
 * Grades a fixed list of public repositories at pinned commits, so the findings can be checked by hand.
 *
 *   npm run calibrate            grade the pinned commits in docs/calibration.json
 *   npm run calibrate -- --pin   move every repository to its latest commit first
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isInstruction } from "../src/collect.ts";
import { agreement, collect, grade, type RepoSource, type Snapshot } from "../src/index.ts";
import { Tree } from "../src/paths.ts";
import { checkFile, ground } from "../src/refs.ts";

type Entry = { repo: string; commit: string; set: string };
const file = new URL("../docs/calibration.json", import.meta.url);
const saved = JSON.parse(readFileSync(file, "utf8")) as { repos: Entry[]; labels: Record<string, string> };
const pin = process.argv.includes("--pin");
const cache = process.env["CALIBRATE_DIR"] ?? join(tmpdir(), "harness-grade-calibration");
mkdirSync(cache, { recursive: true });

const WANTED = ["AGENTS.md", "AGENTS.override.md", "CLAUDE.md", "GEMINI.md", "package.json", "Makefile", "makefile", "GNUmakefile", "justfile", "Justfile", ".justfile", "/.gitignore", "/.claude/", "/.agents/rules/", "/.agent/rules/", "/.github/workflows/", "/.gitlab-ci.yml", "/.circleci/", "CODEOWNERS", "CLAUDE.local.md"];

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
}

function open(entry: Entry): RepoSource {
  const dir = join(cache, entry.repo.replace("/", "__"));
  if (!existsSync(dir)) execFileSync("git", ["clone", "-q", "--depth", "1", "--filter=blob:none", "--no-checkout", `https://github.com/${entry.repo}`, dir]);
  if (pin) entry.commit = git(dir, "rev-parse", "HEAD").trim();
  else if (git(dir, "rev-parse", "HEAD").trim() !== entry.commit) git(dir, "fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", entry.commit);
  // A sparse checkout fetches every file the rubric can read in one request.
  git(dir, "sparse-checkout", "set", "--no-cone", ...WANTED);
  git(dir, "checkout", "-q", "--force", entry.commit);
  const paths: string[] = [];
  const linkPaths = new Set<string>();
  for (const row of git(dir, "ls-tree", "-r", "-z", entry.commit).split("\0")) {
    const [meta = "", path] = row.split("\t");
    if (!path) continue;
    paths.push(path);
    if (meta.startsWith("120000")) linkPaths.add(path);
  }
  return {
    label: entry.repo, url: `https://github.com/${entry.repo}`, commit: entry.commit, paths: paths.sort(), linkPaths,
    async read(path) {
      const copy = join(dir, path);
      if (linkPaths.has(path) || !existsSync(copy)) return git(dir, "show", `${entry.commit}:${path}`);
      return readFileSync(copy, "utf8");
    },
  };
}

/**
 * Recall. Takes every path the engine confirmed, deletes it from the listing, and asks whether the
 * engine now calls it broken. Everything else in the repository stays the same.
 */
function deletions(snapshot: Snapshot): { proved: number; caught: number; tried: number } {
  let proved = 0;
  let caught = 0;
  let tried = 0;
  const whole = ground(snapshot);
  for (const [file, text] of snapshot.files) {
    if (!isInstruction(file)) continue;
    for (const ref of checkFile(file, text, whole).paths) {
      if (ref.status !== "ok" || tried >= 60) continue;
      const tail = ref.text.replace(/^\.\/|\/+$/g, "");
      const left = snapshot.paths.filter((p) => !`/${p}`.includes(`/${tail}/`) && !`/${p}`.endsWith(`/${tail}`) && !`/${p}`.includes(`/${tail}.`));
      if (left.length === snapshot.paths.length || !left.includes(file)) continue;
      tried++;
      const after = checkFile(file, text, { ...whole, tree: new Tree(left) }).paths.find((r) => r.text === ref.text);
      if (after?.status === "broken") proved++;
      if (after?.status === "broken" || after?.status === "suspect") caught++;
    }
  }
  return { proved, caught, tried };
}

const recall = { proved: 0, caught: 0, tried: 0 };
const rows: string[] = [];
const refs: { key: string; excerpt: string }[] = [];
let scored = 0;
let loads = 0;
const differ: string[] = [];
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
for (const entry of saved.repos) {
  if (only && entry.repo !== only && entry.set !== only) continue;
  const snapshot = await collect(open(entry));
  const report = grade(snapshot);
  scored += report.findings.filter((f) => f.check.startsWith("true.") && f.line).length;
  if (report.agents.some((a) => a.load.loaded.length)) {
    loads++;
    if (!agreement(report).same) differ.push(entry.repo);
  }
  const known = ground(snapshot);
  const suspects = new Set([...snapshot.files].filter(([p]) => isInstruction(p)).flatMap(([p, text]) => {
    const found = checkFile(p, text, known);
    return [...found.paths, ...found.commands].filter((r) => r.status === "suspect").map((r) => `${r.file}:${r.line} ${r.text}`);
  }));
  if (process.argv.includes("--recall")) {
    const { proved, caught, tried } = deletions(snapshot);
    recall.proved += proved;
    recall.caught += caught;
    recall.tried += tried;
  }
  const { paths, commands } = report.counts;
  rows.push([entry.repo, entry.commit.slice(0, 7), `${report.letter} ${report.score}`, ...report.agents.map((a) => a.score), paths.ok + paths.broken, paths.broken, commands.ok + commands.broken, commands.broken, paths.unchecked + commands.unchecked].join("\t"));
  for (const f of [...report.findings, ...report.elsewhere.filter((e) => process.argv.includes("--suspects") || !suspects.has(`${e.file}:${e.line} ${e.title.split(": ")[0]}`))]) {
    if (f.check.startsWith("true.") && f.line) refs.push({ key: `${entry.repo} ${f.file}:${f.line} ${f.title.split(": ")[0]}`, excerpt: f.excerpt ?? "" });
  }
}
console.log(["repo", "commit", "grade", "claude", "codex", "antigravity", "paths", "broken", "commands", "broken", "unchecked"].join("\t"));
console.log(rows.join("\n"));
const tally: Record<string, number> = {};
for (const { key, excerpt } of refs) {
  const label = saved.labels[key] ?? "unlabelled";
  tally[label] = (tally[label] ?? 0) + 1;
  if (process.argv.includes("--list") || label === "unlabelled") console.log(`${label}\t${key}\n\t\t${excerpt}`);
}
console.log(`\nBroken references: ${refs.length}, ${scored} of them in files that count toward a score. ${Object.entries(tally).map(([k, n]) => `${k}: ${n}`).join(", ")}`);
console.log(`Agents get different instructions: ${differ.length} of ${loads}. ${differ.join(" ")}`);
if (recall.tried) console.log(`Deleted paths noticed: ${recall.caught} of ${recall.tried}, ${recall.proved} of them as broken`);
if (pin) writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
