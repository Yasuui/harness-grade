import { collect, grade, type AgentId, type Report, type Snapshot } from "../src/index.ts";

type Files = Record<string, string>;

/** An in-memory repository. A value that starts with "-> " is a symbolic link. */
export async function repo(files: Files): Promise<Snapshot> {
  const linkPaths = new Set(Object.keys(files).filter((p) => files[p]?.startsWith("-> ")));
  return collect({
    label: "acme/widgets",
    paths: Object.keys(files).sort(),
    linkPaths,
    read: async (path) => files[path]?.replace(/^-> /, "") ?? null,
  });
}

export async function gradeFiles(files: Files, agents?: AgentId[]): Promise<Report> {
  return grade(await repo(files), agents ? { agents } : {});
}

export function agent(report: Report, id: AgentId) {
  const found = report.agents.find((a) => a.agent === id);
  if (!found) throw new Error(`${id} is not in the report`);
  return found;
}

export const GOOD: Files = {
  "AGENTS.md": [
    "# Widgets", "", "Run `npm test` and `npm run lint` before you open a pull request.",
    "The parser lives in `src/parser/index.ts`. Design notes: [docs](docs/design.md).", "", "Never edit `migrations/`.", "",
  ].join("\n"),
  "CLAUDE.md": "@AGENTS.md\n",
  "package.json": JSON.stringify({ scripts: { test: "node --test", lint: "eslint ." } }),
  "src/parser/index.ts": "", "docs/design.md": "", "migrations/001.sql": "",
  ".github/workflows/ci.yml": "jobs:\n  ci:\n    steps:\n      - run: npm test\n",
  ".claude/settings.json": JSON.stringify({ permissions: { deny: ["Edit(migrations/**)"] } }),
};
