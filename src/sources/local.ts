import { execFile } from "node:child_process";
import { lstat, readdir, readFile, readlink, realpath } from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { RepoSource } from "../collect.ts";
import { SourceError } from "./github.ts";

const run = promisify(execFile);
const SKIP = new Set([".git", "node_modules", ".next", "dist", "build", "target", ".venv", "venv", "__pycache__", ".turbo"]);
const MAX_WALK = 200_000;

async function gitFiles(root: string): Promise<string[] | null> {
  try {
    // fsmonitor is switched off because it is a command that a repository's own config can set.
    const { stdout } = await run("git", ["-c", "core.fsmonitor=false", "-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { maxBuffer: 256 * 1024 * 1024 });
    const gone = await run("git", ["-c", "core.fsmonitor=false", "-C", root, "ls-files", "-z", "--deleted"], { maxBuffer: 256 * 1024 * 1024 });
    const deleted = new Set(gone.stdout.split("\0"));
    return [...new Set(stdout.split("\0").filter((path) => path && !deleted.has(path)))];
  } catch {
    return null;
  }
}

async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  const stack = [root];
  while (stack.length && out.length < MAX_WALK) {
    const dir = stack.pop() ?? root;
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) stack.push(full);
      } else out.push(relative(root, full).split(sep).join("/"));
    }
  }
  return out;
}

/** Reads a folder on disk. Never follows a link out of the folder, and never runs anything in it. */
export async function localSource(folder: string): Promise<RepoSource> {
  const root = await realpath(resolve(folder)).catch(() => {
    throw new SourceError("input", `There is no folder at ${folder}.`);
  });
  if (!(await lstat(root)).isDirectory()) throw new SourceError("input", `${folder} is not a folder.`);
  const tracked = await gitFiles(root);
  const listed = tracked ?? (await walk(root));
  const linkPaths = new Set<string>();
  const paths: string[] = [];
  // Stat only the files that could matter, so large repositories stay fast.
  for (const path of listed) {
    if (/\.(mdc?|json|ya?ml|txt)$|[Mm]akefile$|[Jj]ustfile$|^\.gitignore$|CODEOWNERS$/.test(path)) {
      const stat = await lstat(join(root, path)).catch(() => null);
      if (stat?.isSymbolicLink()) linkPaths.add(path);
      else if (!stat?.isFile()) continue; // Reading a pipe or a device would never finish.
    }
    paths.push(path);
  }
  paths.sort();
  return {
    label: basename(root),
    ...(!tracked && listed.length >= MAX_WALK ? { incomplete: `Only the first ${MAX_WALK} files were listed. Whatever is not on the list is left unchecked.` } : {}),
    paths,
    linkPaths,
    async read(path) {
      const full = join(root, path);
      // An imported link can have any name, so it may not have been noticed while listing.
      if (!linkPaths.has(path) && (await lstat(full).catch(() => null))?.isSymbolicLink()) linkPaths.add(path);
      if (linkPaths.has(path)) return (await readlink(full)).split(sep).join("/");
      const real = await realpath(full).catch(() => null);
      if (!real || (real !== root && !real.startsWith(root + sep))) return null;
      // An import can name any path, so check again here: reading a pipe or a device would never finish.
      if (!(await lstat(real).catch(() => null))?.isFile()) return null;
      return readFile(real, "utf8").catch(() => null);
    },
  };
}
