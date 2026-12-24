import type { RepoSource } from "../collect.ts";

export type RepoRef = { owner: string; repo: string; ref?: string };

export class SourceError extends Error {
  readonly code: "input" | "missing" | "limited" | "empty" | "network";
  constructor(code: SourceError["code"], message: string) {
    super(message);
    this.name = "SourceError";
    this.code = code;
  }
}

const OWNER = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const REPO = /^[\w.-]{1,100}$/;
const REF = /^(?!.*\.\.)[\w./-]{1,200}$/;

/** Accepts owner/repo, owner/repo@ref and GitHub URLs, including /tree/<ref>. */
export function parseRepo(input: string): RepoRef | null {
  let text = input.trim().replace(/^git@github\.com:/i, "").replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "");
  if (!text || /^[a-z]+:\/\//i.test(text)) return null;
  text = text.replace(/[?#].*$/, "").replace(/\/+$/, "");
  let ref: string | undefined;
  const tree = /^([^/]+\/[^/]+)\/(?:tree|commit)\/(.+)$/.exec(text);
  const at = /^([^/]+\/[^/@]+)@(.+)$/.exec(text);
  if (tree) [text, ref] = [tree[1] ?? "", tree[2]];
  else if (at) [text, ref] = [at[1] ?? "", at[2]];
  const [owner = "", name = "", extra] = text.split("/");
  const repo = name.replace(/\.git$/, "");
  if (extra !== undefined || !OWNER.test(owner) || !REPO.test(repo) || /^\.+$/.test(repo)) return null;
  if (ref !== undefined && !REF.test(ref)) return null;
  return { owner, repo, ...(ref ? { ref } : {}) };
}

/** Repeats a read that failed on the network. A refusal from the server is an answer, so it is not repeated. */
export async function again<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (attempt === 2 || signal?.aborted) throw error;
      await new Promise((done) => setTimeout(done, 250 * 2 ** attempt));
    }
  }
}

type TreeEntry = { path?: unknown; type?: unknown; mode?: unknown };

const encode = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/**
 * Reads a public repository with two API calls: one to pin the commit, one for the file list.
 * File contents come from raw.githubusercontent.com. Works in a browser, so the site needs no server.
 */
export async function githubSource(ref: RepoRef, options: { fetch?: typeof fetch; token?: string; signal?: AbortSignal } = {}): Promise<RepoSource> {
  const get = options.fetch ?? fetch;
  const label = `${ref.owner}/${ref.repo}`;
  const api = `https://api.github.com/repos/${ref.owner}/${ref.repo}`;
  const signal = options.signal ? { signal: options.signal } : {};

  async function call(url: string, accept: string): Promise<Response> {
    let res: Response;
    try {
      res = await again(() => get(url, { ...signal, headers: { accept, ...(options.token ? { authorization: `Bearer ${options.token}` } : {}) } }), options.signal);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new SourceError("network", "Could not reach GitHub. Check your connection and try again.");
    }
    if (res.ok) return res;
    if (res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0")) {
      const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
      const minutes = reset ? Math.max(1, Math.ceil((reset - Date.now()) / 60_000)) : 60;
      throw new SourceError("limited", `GitHub's limit for unsigned requests is used up. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`);
    }
    if (res.status === 409) throw new SourceError("empty", `${label} is empty.`);
    if (res.status === 404 || res.status === 422) throw new SourceError("missing", `Could not find ${label}${ref.ref ? ` at ${ref.ref}` : ""}. It may be private, renamed or misspelled.`);
    throw new SourceError("network", `GitHub answered with status ${res.status}. Try again in a moment.`);
  }

  const commit = (await (await call(`${api}/commits/${encode(ref.ref ?? "HEAD")}`, "application/vnd.github.sha")).text()).trim();
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new SourceError("network", "GitHub sent an answer this tool does not understand.");
  const listing = (await (await call(`${api}/git/trees/${commit}?recursive=1`, "application/vnd.github+json")).json()) as { tree?: TreeEntry[]; truncated?: boolean };
  const paths: string[] = [];
  const linkPaths = new Set<string>();
  for (const entry of listing.tree ?? []) {
    if (typeof entry.path !== "string" || entry.type === "tree") continue;
    paths.push(entry.path);
    if (entry.mode === "120000") linkPaths.add(entry.path);
  }
  paths.sort();

  return {
    label,
    url: `https://github.com/${label}`,
    commit,
    paths,
    linkPaths,
    ...(listing.truncated ? { incomplete: "GitHub cut the file list short because the repository is very large. Some paths may look missing when they are not." } : {}),
    async read(path) {
      let res: Response;
      try {
        res = await again(() => get(`https://raw.githubusercontent.com/${label}/${commit}/${encode(path)}`, signal), options.signal);
      } catch (error) {
        if (options.signal?.aborted) throw error;
        throw new SourceError("network", `Could not read ${path} from GitHub.`);
      }
      // Raw files of a private repository need the API, which is the only place the token goes.
      if (res.status === 404 && options.token) return (await call(`${api}/contents/${encode(path)}?ref=${commit}`, "application/vnd.github.raw+json")).text();
      if (res.status === 404) return null;
      if (res.status === 429) throw new SourceError("limited", "GitHub is limiting file downloads. Try again in a few minutes.");
      if (!res.ok) throw new SourceError("network", `Could not read ${path} from GitHub (status ${res.status}).`);
      return res.text();
    },
  };
}
