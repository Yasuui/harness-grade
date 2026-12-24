/** Joins and normalises a repository path. Returns null when it would leave the repository. */
export function resolvePath(dir: string, target: string): string | null {
  const parts = dir ? dir.split("/") : [];
  for (const part of target.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
}

export function dirOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut === -1 ? "" : path.slice(0, cut);
}

export function baseOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Fast existence checks over a repository listing. */
export class Tree {
  readonly files: Set<string>;
  readonly dirs = new Set<string>();
  readonly #paths: readonly string[];

  constructor(paths: readonly string[]) {
    this.#paths = paths;
    this.files = new Set(paths);
    for (const path of paths) {
      let dir = dirOf(path);
      while (dir && !this.dirs.has(dir)) {
        this.dirs.add(dir);
        dir = dirOf(dir);
      }
    }
  }

  has(path: string): boolean {
    return this.files.has(path) || this.dirs.has(path);
  }

  /** True when some file or directory ends with the given path, or matches it apart from an extension. */
  hasAnywhere(path: string): boolean {
    const tail = `/${path}`;
    for (const p of this.#paths) {
      if (p.endsWith(tail) || p.startsWith(`${path}.`)) return true;
      if (p.includes(`${tail}/`) || p.includes(`${tail}.`)) return true;
    }
    return false;
  }

  /** True when a parent of the path is itself a file entry: a submodule or a linked directory. */
  isOpaque(path: string): boolean {
    let dir = dirOf(path);
    while (dir) {
      if (this.files.has(dir)) return true;
      dir = dirOf(dir);
    }
    return false;
  }

  find(test: (path: string) => boolean): string[] {
    return this.#paths.filter(test);
  }
}
