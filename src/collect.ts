import { scan } from "./markdown.ts";
import { baseOf, dirOf, resolvePath } from "./paths.ts";
import type { Snapshot } from "./types.ts";

/** Where files come from: a folder on disk, the GitHub API, or a test. */
export type RepoSource = {
  label: string;
  url?: string;
  commit?: string;
  /** Why `paths` is not the whole repository, when it is not. */
  incomplete?: string;
  paths: readonly string[];
  /** Paths that are symbolic links. Reading one returns the link target as text. */
  linkPaths?: ReadonlySet<string>;
  read(path: string): Promise<string | null>;
};

const MAX_FILES = 200;
const MAX_CHARS = 512 * 1024;
const MAX_CONFIGS = 60;
const IGNORED_DIR = /(^|\/)(node_modules|vendor|third_party|\.git|dist|build|\.next|target|\.venv|venv)\//;

export function isInstruction(path: string): boolean {
  if (IGNORED_DIR.test(path)) return false;
  const base = baseOf(path);
  if (/^(AGENTS|AGENTS\.override|CLAUDE|CLAUDE\.local|GEMINI)\.md$/.test(base)) return true;
  return /^\.agents?\/rules\/[^/]+\.md$/.test(path) || /^\.claude\/rules\/.+\.md$/.test(path);
}

function isConfig(path: string): boolean {
  if (IGNORED_DIR.test(path)) return false;
  return /(^|\/)(package\.json|GNUmakefile|[Mm]akefile|\.?[Jj]ustfile)$/.test(path);
}

function isPolicy(path: string): boolean {
  return (
    path === ".gitignore" ||
    /^(\.github\/|docs\/)?CODEOWNERS$/.test(path) ||
    path === ".claude/settings.json" ||
    path === ".gitlab-ci.yml" ||
    path === ".circleci/config.yml" ||
    /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)
  );
}

const depth = (path: string) => path.split("/").length;
const shallowFirst = (a: string, b: string) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0);

/** Reads only the files the rubric needs. Same steps for a local folder and for GitHub. */
export async function collect(source: RepoSource): Promise<Snapshot> {
  const known = new Set(source.paths);
  const files = new Map<string, string>();
  const links = new Map<string, string>();
  const limits: string[] = source.incomplete ? [source.incomplete] : [];

  async function load(path: string, hops = 0): Promise<void> {
    if (files.has(path) || links.has(path) || !known.has(path)) return;
    const text = await source.read(path);
    if (text === null) return;
    if (source.linkPaths?.has(path)) {
      const target = resolvePath(dirOf(path), text.trim());
      if (target === null || text.startsWith("/") || hops > 4) return;
      links.set(path, target);
      await load(target, hops + 1);
      return;
    }
    if (text.length > MAX_CHARS) limits.push(`${path} is very large, so only the first 512 KB was read.`);
    files.set(path, text.slice(0, MAX_CHARS));
  }

  async function loadAll(paths: string[]): Promise<void> {
    for (let i = 0; i < paths.length; i += 12) await Promise.all(paths.slice(i, i + 12).map((p) => load(p)));
  }

  const instructions = source.paths.filter(isInstruction).sort(shallowFirst);
  if (instructions.length > MAX_FILES) {
    limits.push(`Read the first ${MAX_FILES} of ${instructions.length} instruction files, shallowest first.`);
  }
  const configs = source.paths.filter(isConfig).sort(shallowFirst);
  if (configs.length > MAX_CONFIGS) {
    limits.push(`Read ${MAX_CONFIGS} of ${configs.length} package.json, Makefile and justfile files. A script that is not in those is left unchecked.`);
  }
  await loadAll([...instructions.slice(0, MAX_FILES), ...configs.slice(0, MAX_CONFIGS), ...source.paths.filter(isPolicy)]);

  // Imports can point at files that are not instruction files themselves.
  let frontier = instructions.slice(0, MAX_FILES).filter((p) => /(AGENTS|CLAUDE|CLAUDE\.local|GEMINI)\.md$|^\.(claude|agents?)\/rules\//.test(p));
  for (let hop = 0; hop < 4 && frontier.length; hop++) {
    const next = new Set<string>();
    for (const linked of frontier) {
      const path = follow(links, linked); // The text of a link is stored under the file it points at.
      const text = files.get(path);
      if (text === undefined) continue;
      for (const target of [...importsOf(path, text), ...includesOf(path, text)]) if (known.has(target) && !files.has(target) && !links.has(target)) next.add(target);
    }
    frontier = [...next].slice(0, MAX_FILES);
    await loadAll(frontier);
  }

  return {
    label: source.label,
    ...(source.url ? { url: source.url } : {}),
    ...(source.commit ? { commit: source.commit } : {}),
    paths: source.paths,
    files,
    links,
    ...(source.incomplete ? { partial: true } : {}),
    ...(limits.length ? { incomplete: limits.join(" ") } : {}),
  };
}

/** Repository files that Claude Code pulls in with @path, relative to the file that names them. */
export function importsOf(path: string, text: string): string[] {
  const out: string[] = [];
  for (const token of scan(text).tokens) {
    if (token.kind !== "import" || /^[~/]/.test(token.text)) continue;
    const target = resolvePath(dirOf(path), token.text);
    if (target) out.push(target);
  }
  return out;
}

/** Repository files that Antigravity pulls in with @[label](path). A bare @path is only a reference there. */
export function includesOf(path: string, text: string): string[] {
  return includesByLine(path, text).map((include) => include.target);
}

export function includesByLine(path: string, text: string): { line: number; target: string }[] {
  const out: { line: number; target: string }[] = [];
  for (const { line, text: prose } of scan(text).prose) {
    for (const m of prose.matchAll(/@\[[^\]\n]{0,300}\]\(([^)\s]{1,500})\)/g)) {
      const target = /^[~/]/.test(m[1] ?? "") ? null : resolvePath(dirOf(path), m[1] ?? "");
      if (target) out.push({ line, target });
    }
  }
  return out;
}

export function followLink(snapshot: Snapshot, path: string): string {
  return follow(snapshot.links, path);
}

function follow(links: ReadonlyMap<string, string>, path: string): string {
  let at = path;
  for (let i = 0; i < 6; i++) {
    const next = links.get(at);
    if (next === undefined) return at;
    at = next;
  }
  return at;
}

export function textOf(snapshot: Snapshot, path: string): string | undefined {
  return snapshot.files.get(followLink(snapshot, path));
}
