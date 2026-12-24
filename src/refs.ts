import { textOf } from "./collect.ts";
import { scan, type Token } from "./markdown.ts";
import { baseOf, dirOf, resolvePath, Tree } from "./paths.ts";
import type { Snapshot } from "./types.ts";

/**
 * Compares what an instruction file says with what is in the repository.
 *
 * The rule for this module: a wrong "broken" is worse than a missed one. "broken" needs proof: a dead
 * link, a script nobody defines, or a file that now lives somewhere else. A path in inline code that is
 * simply absent is "suspect". It is shown, but it costs nothing. Anything ambiguous is "unchecked".
 */
export type RefStatus = "ok" | "broken" | "suspect" | "unchecked";

export type Ref = {
  kind: "path" | "command";
  status: RefStatus;
  /** What the file says. */
  text: string;
  file: string;
  line: number;
  why?: string;
  /** Where the file is now, when it moved. */
  now?: string;
};

export type Command = Ref & { kind: "command"; tests: boolean; checks: boolean };

export type FileRefs = { paths: Ref[]; commands: Command[] };

const GENERATED = new Set([
  "dist", "build", "out", "node_modules", ".next", ".nuxt", "coverage", "target", "tmp", "temp", ".venv", "venv",
  "__pycache__", ".cache", "logs", "log", ".turbo", ".git", "artifacts", "output", "generated", "screenshots", "reports", "test-results", "playwright-report",
]);
const PLACEHOLDER = /(^|[/._-])(path\/to|foo|bar|baz|qux|your|my|example|examples?-|some|xxx+|name|filename|new|xx|x)([/._-]|$)/i;
/** YOUR_NAME and YYYY-MM are placeholders. snake_case is not, so this one minds the case. */
const SHOUTED = /YYYY|NNN|0000|[A-Z]{2,}_[A-Z]+/;
const HEDGED =
  /\b(create[sd]?|creating|add (a|an|new)|adding|generat\w+|writes? (to|a|an)|written to|output\w*|emit\w*|saved? (to|as|in)|e\.g\.|example|for instance|such as|new file|rename[sd]?|remov\w+|delet\w+|deprecated|legacy|former\w*|previous\w*|used to|no longer|(does|do|did) not exist|(doesn|don|didn)['’]t exist|must not exist|instead of|gitignored?|git-ignored|ignored|untracked|optional\w*|if (it is |it's )?(present|it exists|exists|available)|when present|would|private|locally|local-only)\b/i;
/** Words that say the paths nearby belong to some other repository or package. */
const ELSEWHERE =
  /\b(charts?|infra|other|another|separate|different|sibling|upstream|external|private|that|its|their|installed|published|consumer) (repo|repository|package|project|checkout)s?\b|`[\w.-]+\/[\w.-]+` (checkout|clone)\b|\b(?!(?:this|the|our|same|a|every|each|whole|entire|root|git|per|main|mono)\b)[\w-]+ repo(sitory)?\b|github\.com\/[\w-]+\/[\w.-]+/i;
/** "Prettier's `src/x.js`" and "in grafana-enterprise `pkg/x`" both name an owner right before the path. */
const OWNER_BEFORE = /(\b[A-Z][\w.-]*['’]s|\b(in|from|of) (?!(?:the|this|our|a|an|each|file|files|folder|directory|dir|path|package|module|and|or|either|under|both|e\.g)\b)[\w@/]+-[\w@/-]+)\s*[("]?\s*$/;
const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".py", ".rs", ".go", ".md", ".mdx"];
const SHELL = new Set(["bash", "sh", "shell", "zsh", "console", "terminal", "fish"]);
/** Blocks with no language hold prose as often as commands, so a miss in one proves nothing without a $ prompt. */
const MAYBE_SHELL = new Set(["", "text", "txt"]);
const MAX_CONTEXT = 1_500;

const isPlaceholder = (path: string) => PLACEHOLDER.test(path) || SHOUTED.test(path);

function gitignoreNames(snapshot: Snapshot): Set<string> {
  const names = new Set<string>();
  for (const raw of (textOf(snapshot, ".gitignore") ?? "").split("\n")) {
    const line = raw.trim().replace(/^\/|\/$/g, "").replace(/^\*\*\//, "");
    if (line && !/^[#!]/.test(line) && !/[*?[]/.test(line)) names.add(line);
  }
  return names;
}

function isIgnored(path: string, names: Set<string>): boolean {
  if (names.has(path)) return true;
  const parts = path.split("/");
  return parts.some((part, i) => GENERATED.has(part) || part.startsWith(".env") || names.has(part) || names.has(parts.slice(0, i + 1).join("/")));
}

/** Turns a token into a path worth looking up, or null when it is not one. */
export function pathCandidate(raw: string): string | null {
  let text = raw.replace(/[#?].*$/, "").replace(/:\d+(?:[-:]\d+)*$/, "").replace(/(\.\w+):[A-Za-z_]\w*$/, "$1").replace(/[.,;:]+$/, "");
  if (text.startsWith("./")) text = text.slice(2);
  try {
    text = decodeURIComponent(text);
  } catch {
    return null;
  }
  if (!text || text.length > 300) return null;
  if (/[\s*{}<>$|…%\\=,"'!^&;]/.test(text) || text.includes("//") || text.includes("://")) return null;
  if (/^actions\//.test(text)) return null; // GitHub Actions, not folders.
  if (/^[/~@+-]/.test(text) || /^[\w.-]+:/.test(text)) return null;
  // Brackets and parentheses are fine as whole route segments, as in app/[slug]/(group)/page.tsx.
  if (text.split("/").some((part) => /[[\]()]/.test(part) && !/^[\w.-]*(\[[\w.-]+\]+|\([\w.-]+\))[\w.-]*$/.test(part))) return null;
  return text;
}

type Look = { tree: Tree; ignored: Set<string>; dir: string };

function exists(path: string, tree: Tree): boolean {
  return tree.has(path) || EXTENSIONS.some((ext) => tree.files.has(path + ext));
}

function lookUp(candidate: string, look: Look, strict: boolean): RefStatus {
  const { tree, dir } = look;
  const clean = candidate.replace(/\/+$/, "");
  const tries: string[] = [];
  let at: string | null = dir;
  while (at !== null) {
    const full = resolvePath(at, clean);
    if (full) tries.push(full);
    at = at ? dirOf(at) : null;
  }
  if (!tries.length) return "unchecked";
  if (tries.some((p) => exists(p, tree))) return "ok";
  if (tries.some((p) => tree.isOpaque(p) || isIgnored(p, look.ignored))) return "unchecked";
  if (strict) return "broken"; // A link has one meaning. Finding the same name elsewhere does not make it work.
  if (!clean.startsWith("..") && tree.hasAnywhere(clean)) return "ok";
  const segments = clean.split("/");
  // Inline code: only a claim about this repository when its first folder is really here.
  const first = segments[0] ?? "";
  // Two bare names, such as `enterprise/search` or `pkg/export`, are as often a module or a label as a folder.
  if (segments.length === 2 && candidate === clean && !/\.[a-z]\w*$/i.test(clean)) return "unchecked";
  // Each person has their own copy of these, and it is usually not committed.
  if (/(^|\/)\.[\w-]+\/settings(\.local)?\.json$/.test(clean)) return "unchecked";
  const anchored = tries.some((p) => {
    const cut = p.length - clean.length + first.length;
    return tree.dirs.has(p.slice(0, cut));
  });
  return anchored ? "suspect" : "unchecked";
}

const COMMON_NAME = /^(index|main|mod|lib|page|layout|route|readme|types?|utils?|helpers?|constants?|config|settings|common|shared|core|api|app|src|tests?|specs?|fixtures?|components?|features?|services?|modules?|models?|views?|hooks|styles?|assets|scripts|docs|server|client|cloud|package)(\.|$)/i;

/** Where a missing file or folder lives now, when its name is distinctive enough to be sure. */
function movedTo(candidate: string, dir: string, tree: Tree): string | null {
  const name = baseOf(candidate.replace(/\/+$/, ""));
  if (COMMON_NAME.test(name) || name.length < 4) return null;
  const isFile = /\.[a-z]\w*$/i.test(name) && !candidate.endsWith("/");
  const found = isFile || !candidate.endsWith("/")
    ? tree.find((p) => baseOf(p) === name || (!isFile && EXTENSIONS.some((ext) => baseOf(p) === name + ext)))
    : [...tree.dirs].filter((d) => baseOf(d) === name);
  // Prefer the package the instructions are in, then settle only for a single answer.
  const scope = dir.split("/").slice(0, 3).join("/");
  const near = found.filter((p) => scope && p.startsWith(`${scope}/`));
  const best = near.length ? near : found;
  return best.length === 1 ? (best[0] ?? null) : null;
}

/** Scripts, make targets and just recipes that the repository defines. */
export type Tasks = {
  scripts: Set<string>;
  /** Scripts that exist but do nothing, such as the one `npm init` writes. */
  idle: Set<string>;
  hasPackageJson: boolean;
  scriptsComplete: boolean;
  make: Set<string> | null;
  just: Set<string> | null;
  makeOpen: boolean;
  justOpen: boolean;
};

const IDLE = /^\s*(true|:|exit 0|echo\b[^&|;]*(&&\s*exit [01])?)\s*$/;

export function readTasks(snapshot: Snapshot): Tasks {
  const scripts = new Set<string>();
  const idle = new Set<string>();
  let packages = 0;
  let read = 0;
  let make: Set<string> | null = null;
  let just: Set<string> | null = null;
  let makeOpen = false;
  let justOpen = false;
  for (const path of snapshot.paths) {
    const base = baseOf(path);
    const text = textOf(snapshot, path);
    if (base === "package.json") {
      packages++;
      if (text === undefined) continue;
      read++;
      try {
        const parsed: unknown = JSON.parse(text);
        const found = parsed && typeof parsed === "object" && "scripts" in parsed ? parsed.scripts : null;
        if (found && typeof found === "object") for (const [name, body] of Object.entries(found)) {
          if (typeof body === "string" && IDLE.test(body)) idle.add(name);
          else scripts.add(name);
        }
      } catch {
        read--; // Unparseable: treat its scripts as unknown.
      }
    } else if (/^(GNUm|[Mm])akefile$/.test(base)) {
      make ??= new Set();
      if (text === undefined) makeOpen = true;
      else {
        if (/^\s*-?include\s|^[^\s#:=]*%[^:=]*:|\$\(eval|^\$[({][^\n]*:/m.test(text)) makeOpen = true;
        for (const m of text.matchAll(/^([\w./ -]+?)\s*::?(?!=)/gm)) for (const name of (m[1] ?? "").split(/\s+/)) if (name) make.add(name);
      }
    } else if (/^\.?[Jj]ustfile$/.test(base)) {
      just ??= new Set();
      if (text === undefined) justOpen = true;
      else {
        if (/^\s*(import|mod)\s/m.test(text)) justOpen = true;
        for (const m of text.matchAll(/^@?([A-Za-z_][\w-]*)(?:\s[^:\n]*)?:(?!=)/gm)) if (m[1]) just.add(m[1]);
        for (const m of text.matchAll(/^alias\s+([\w-]+)\s*:=/gm)) if (m[1]) just.add(m[1]);
      }
    }
  }
  return { scripts, idle, hasPackageJson: packages > 0, scriptsComplete: read === packages, make, just, makeOpen, justOpen };
}

const TEST_WORD = /(^|[\s:/_-])(tests?|testonly|pytest|vitest|jest|nextest|rspec|playwright|unittest|ctest|verify|e2e)(?=$|[\s:/_.-])/i;
const CHECK_WORD = /(^|[\s:/_-])(lint\w*|typecheck|type-check|types|tsc|eslint|biome|ruff|mypy|pyright|clippy|fmt|format|prettier|vet|golangci-lint|shellcheck|check|verify|prek|pre-commit)(?=$|[\s:/_.-])/i;
const PACKAGE_TOOL = /^(npm|pnpm|yarn|bun|npx|bunx|pip3?|uvx?|poetry|cargo|go|composer|bundle|mix|dotnet|pre-commit|prek)$/;
const SETUP_WORD = /^(install|i|ci|add|get|remove|rm|uninstall|update|upgrade|up|sync)$/;

/** `npm install vitest` names a test tool, but it does not run a test. */
export function isSetup(words: string[]): boolean {
  const pip = /^python3?$/.test(words[0] ?? "") && words.includes("pip");
  if (!pip && !PACKAGE_TOOL.test(words[0] ?? "")) return false;
  const plain = words.slice(1).filter((w) => !w.startsWith("-"));
  return !/^(run|run-script|test|t)$/.test(plain[0] ?? "") && plain.slice(0, 3).some((w) => SETUP_WORD.test(w));
}
const VALUE_FLAGS = new Set(["-C", "--dir", "--prefix", "--filter", "-F", "-w", "--workspace", "--cwd"]);
const NEEDS: Record<string, [RegExp, string]> = {
  cargo: [/(^|\/)Cargo\.toml$/, "Cargo.toml"],
  go: [/(^|\/)go\.mod$/, "go.mod"],
  pytest: [/\.py$/, "Python files"],
  ruff: [/\.py$/, "Python files"],
  mypy: [/\.py$/, "Python files"],
  mix: [/(^|\/)mix\.exs$/, "mix.exs"],
  dotnet: [/\.(sln|slnx|csproj|fsproj)$/, ".NET project files"],
};

/** Options of npm, make and just that take no value. After any other option, the next word may be its value. */
const PLAIN_FLAG = /^(-[skBinqwerd]|-j\d*|--(silent|quiet|if-present|recursive|parallel|workspaces|keep-going|always-make|dry-run|just-print|ignore-errors|no-print-directory|verbose|yes))$/;
const maybeValue = (rest: string[], word: string): boolean => {
  const before = rest[rest.indexOf(word) - 1] ?? "";
  return /^-[^=]*$/.test(before) && !PLAIN_FLAG.test(before);
};

type Verdict = { status: RefStatus; why?: string };

function judge(words: string[], tasks: Tasks, look: Look): Verdict {
  const [tool = "", ...rest] = words;
  if (rest.some((w) => /[<>{}*$…]|^\.\.\.$/.test(w)) && !/^(cargo|go|pytest)$/.test(tool)) return { status: "unchecked" };

  // Asking a tool about itself needs no project, and a path that leaves this folder is about another one.
  if (rest.some((w) => /^(--help|--version|--list|-h|-V)$/.test(w) || /^(--?[\w-]+=)?(\.\.\/|\.\.$|\/|~)/.test(w))) return { status: "unchecked" };

  if (/^(npm|pnpm|yarn|bun)$/.test(tool)) {
    const plain: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      const word = rest[i] ?? "";
      if (word === "--") break;
      if (VALUE_FLAGS.has(word)) i++;
      else if (!word.startsWith("-")) plain.push(word);
    }
    let [first = "", second = ""] = plain;
    if (tool === "yarn" && first === "workspace") [first, second] = [plain[2] ?? "", plain[3] ?? ""];
    const explicit = first === "run" || first === "run-script";
    const script = explicit ? second : first === "t" ? "test" : first;
    if (!script) return { status: "unchecked" };
    if (tasks.scripts.has(script)) return { status: "ok" };
    if (tasks.idle.has(script)) return { status: "broken", why: `the "${script}" script does nothing` };
    if (rest.includes("--if-present")) return { status: "unchecked" }; // The author allows for it to be missing.
    // "pnpm vitest" runs a binary and "pnpm install" is built in, so only a named script can be wrong.
    if (!explicit && !(script === "test" && tool !== "bun")) return { status: "unchecked" };
    // `yarn run` and `bun run` also run installed binaries, so only a name like build:docs must be a script.
    if (explicit && (/[./]/.test(script) || (/^(yarn|bun)$/.test(tool) && !script.includes(":")))) return { status: "unchecked" };
    if (maybeValue(rest, script)) return { status: "unchecked" };
    if (!tasks.hasPackageJson) return { status: "broken", why: "the repository has no package.json" };
    if (!tasks.scriptsComplete) return { status: "unchecked" };
    return { status: "broken", why: `no package.json defines a "${script}" script` };
  }

  if (tool === "make" || tool === "just") {
    // -f names a build file that was not read, so its targets are unknown.
    if (rest.some((w) => /^(-f|--(file|makefile|justfile)(=|$))/.test(w))) return { status: "unchecked" };
    const targets = rest.filter((w, i) => !/^-|=|^\d+$/.test(w) && !/^-C$/.test(rest[i - 1] ?? ""));
    const defined = tool === "make" ? tasks.make : tasks.just;
    const open = tool === "make" ? tasks.makeOpen : tasks.justOpen;
    const target = targets[0];
    if (target && !defined?.has(target) && maybeValue(rest, target)) return { status: "unchecked" };
    if (!defined) return target && /^[a-z][\w-]*$/.test(target) ? { status: "broken", why: `the repository has no ${tool === "make" ? "Makefile" : "justfile"}` } : { status: "unchecked" };
    if (!target || defined.has(target)) return { status: target ? "ok" : "unchecked" };
    return open || !/^[\w-]+$/.test(target) ? { status: "unchecked" } : { status: "broken", why: `no ${tool === "make" ? "Makefile" : "justfile"} defines "${target}"` };
  }

  const runner = /^(bash|sh|zsh|python3?|node|tsx|ruby|deno)$/.test(tool);
  const script = runner ? rest.find((w) => !w.startsWith("-")) : /^\.?\.?\//.test(tool) || /^[\w.-]+\/.+\.(sh|py|m?js|ts|rb)$/.test(tool) ? tool : undefined;
  if (script !== undefined) {
    const candidate = pathCandidate(script);
    if (!candidate || isPlaceholder(candidate) || (!candidate.includes("/") && !tool.startsWith("./"))) return { status: "unchecked" };
    const status = lookUp(candidate, look, false); // A missing one may be a binary that a build creates.
    return status === "broken" || status === "suspect" ? { status, why: `${candidate} is not in the repository` } : { status };
  }

  const need = NEEDS[tool];
  // `go install x@latest` and `cargo install y` set up a tool and need no project.
  if (/^(go|cargo|dotnet|mix)$/.test(tool) && !/^(test|build|run|check|clippy|fmt|vet|bench|nextest|generate|doc|compile|format)$/.test(rest.find((w) => !/^[-+]/.test(w)) ?? "")) return { status: "unchecked" };
  if (need && look.tree.find((p) => need[0].test(p)).length) return { status: "ok" };
  // Go needs a module only for packages of this repository, written ./x. .NET can run a single .cs file.
  if (tool === "go" && !rest.some((w) => w.startsWith("./"))) return { status: "unchecked" };
  if (tool === "dotnet" && rest.some((w) => w.endsWith(".cs"))) return { status: "unchecked" };
  if (rest.some((w) => w.startsWith("--manifest-path"))) return { status: "unchecked" };
  return need ? { status: "broken", why: `the repository has no ${need[1]}` } : { status: "unchecked" };
}

const TOOLS =
  /^(npm|pnpm|yarn|bun|npx|bunx|make|just|bash|sh|zsh|python3?|node|tsx|ruby|deno|cargo|go|pytest|ruff|mypy|pyright|mix|dotnet|uv|uvx|poetry|hatch|tox|nox|gradle|\.\/gradlew|mvn|bazel|nx|turbo|rake|bundle|swift|xcodebuild|flutter|dart|composer|php|phpunit|tsc|eslint|biome|vitest|jest|breeze|prek|pre-commit|golangci-lint|shellcheck|cmake|ctest|zig|\.\.?\/\S+|[\w.-]+\/\S+\.(sh|py|m?js|ts|rb))$/;

/**
 * Splits a line of shell into simple commands, with quotes removed the way a shell removes them.
 * Good enough for documentation, not a shell parser.
 */
export function splitCommands(line: string): string[][] {
  const commands: string[][] = [[]];
  let word: string | null = null;
  let quote = "";
  const end = () => {
    if (word !== null) commands.at(-1)?.push(word);
    word = null;
  };
  const text = line.replace(/^\s*(\$|>|%|❯)\s+/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? "";
    if (quote) {
      if (c === quote) quote = "";
      else word += c;
    } else if ((c === '"' || c === "'") && text.includes(c, i + 1)) {
      quote = c;
      word ??= "";
    } else if (/\s/.test(c)) end();
    else if (c === "#" && word === null) break;
    else if (/[;|]/.test(c) || text.startsWith("&&", i)) {
      end();
      commands.push([]);
      if (c === "&") i++;
    } else word = (word ?? "") + c;
  }
  end();
  return commands
    .map((words) => words.slice(Math.max(0, words.findIndex((w) => !/^[A-Z_][A-Z0-9_]*=/.test(w)))))
    .filter((words) => words[0] && TOOLS.test(words[0]));
}

/** For each line, the number of the line that opened the code block it is in, or 0. */
function fences(lines: string[]): number[] {
  let open = 0;
  return lines.map((line, i) => {
    const mark = /^\s*(`{3,}|~{3,})/.test(line);
    const inside = open;
    if (mark) open = open ? 0 : i + 1;
    return inside;
  });
}

/** Keeps the part of a long line that surrounds the reference, so one huge line cannot slow every check. */
function near(line: string, said: string): string {
  if (line.length <= MAX_CONTEXT) return line;
  const at = Math.max(0, line.indexOf(said));
  return line.slice(Math.max(0, at - MAX_CONTEXT / 2), at + MAX_CONTEXT / 2);
}

/** The text that says what a reference is about: its paragraph or list item so far, and the header of its table. */
function around(lines: string[], fenced: number[], line: number, said: string): string {
  const own = near(lines[line - 1] ?? "", said);
  const cut = (text: string | undefined) => (text ?? "").slice(-MAX_CONTEXT);
  if (own.trimStart().startsWith("|")) {
    let top = line - 1;
    while (top > 0 && line - top < 200 && (lines[top - 1] ?? "").trimStart().startsWith("|")) top--;
    return `${cut(lines[top])} ${own}`;
  }
  // A command block takes its meaning from the paragraph that introduces it.
  let end = line;
  const opener = fenced[line - 1] ?? 0;
  if (opener) {
    end = opener - 1;
    while (end > 1 && !(lines[end - 1] ?? "").trim()) end--;
  }
  let top = Math.max(0, end - 1);
  while (top > 0 && end - top < 6 && !/^\s*([-*+]|\d+[.)])\s/.test(lines[top] ?? "") && (lines[top - 1] ?? "").trim() && !/^\s*#/.test(lines[top - 1] ?? "")) top--;
  const before = lines.slice(top, opener ? end : end - 1).map(cut).join(" ").slice(-MAX_CONTEXT);
  return `${before} ${own}`;
}

/** True when the text names another repository, such as `acme/charts`, so its paths are not ours to check. */
function namesOtherRepo(context: string, said: string, tree: Tree): boolean {
  if (ELSEWHERE.test(context)) return true;
  const at = context.lastIndexOf(`\`${said}`);
  if (at > 0 && OWNER_BEFORE.test(context.slice(0, at))) return true;
  for (const m of context.matchAll(/`([A-Za-z][\w-]*)\/([\w-]+)`/g)) {
    if (/^[A-Z]/.test(m[1] ?? "") && !tree.dirs.has(m[1] ?? "")) return true;
  }
  return false;
}

export type Grounding = { tree: Tree; ignored: Set<string>; tasks: Tasks; partial: boolean };

export function ground(snapshot: Snapshot): Grounding {
  return { tree: new Tree(snapshot.paths), ignored: gitignoreNames(snapshot), tasks: readTasks(snapshot), partial: snapshot.partial === true };
}

export function checkFile(path: string, text: string, { tree, ignored, tasks, partial }: Grounding): FileRefs {
  const { tokens, lines } = scan(text);
  const fenced = fences(lines);
  const look: Look = { tree, ignored, dir: dirOf(path) };
  const paths = new Map<string, Ref>();
  const commands = new Map<string, Command>();

  const addPath = (token: Token, candidate: string, strict: boolean) => {
    let status = lookUp(candidate, look, strict);
    let now: string | null = null;
    if (status === "broken" || status === "suspect") {
      const close = `${(lines[token.line - 2] ?? "").slice(-MAX_CONTEXT)} ${near(lines[token.line - 1] ?? "", token.text)}`;
      if (partial || isPlaceholder(candidate) || (token.kind !== "link" && (HEDGED.test(close) || namesOtherRepo(around(lines, fenced, token.line, token.text), token.text, tree)))) status = "unchecked";
      else {
        now = movedTo(candidate, look.dir, tree);
        if (now) status = "broken";
      }
    }
    if (!paths.has(candidate)) paths.set(candidate, { kind: "path", status, text: candidate, file: path, line: token.line, ...(now ? { why: `moved to ${now}`, now } : status === "broken" || status === "suspect" ? { why: "not in the repository" } : {}) });
  };

  for (const token of tokens) {
    const loose = token.kind === "fence" && MAYBE_SHELL.has(token.lang ?? "") && !/^\$\s/.test(token.text);
    if (token.kind === "fence" && !SHELL.has(token.lang ?? "") && !MAYBE_SHELL.has(token.lang ?? "")) continue;
    if (token.kind === "span" || token.kind === "fence") {
      // One bare path in backticks is a path. It is a command when it starts with ./ or has arguments.
      const found = splitCommands(token.text).filter((words) => words.length > 1 || !/^(\.\.|[\w.-]+)\//.test(words[0] ?? "") || token.kind === "fence");
      for (const words of found) {
        // A single word such as `make` or `node` is the name of a tool, not an instruction to run it.
        if (words.length < 2 && !/[/]/.test(words[0] ?? "") && !/^(pytest|tox|nox)$/.test(words[0] ?? "")) continue;
        const said = words.join(" ");
        if (commands.has(said)) continue;
        let { status, why } = judge(words, tasks, look);
        if ((status === "broken" || status === "suspect") && (partial || loose || HEDGED.test(near(lines[token.line - 1] ?? "", said)) || namesOtherRepo(around(lines, fenced, token.line, said), said, tree))) [status, why] = ["unchecked", undefined];
        // Help, a version, or an optional script that is missing proves nothing about the work.
        const runs = !isSetup(words) && !(status === "unchecked" && words.some((w) => /^--(if-present|help|version)$/.test(w)));
        commands.set(said, {
          kind: "command", status, text: said, file: path, line: token.line, ...(why ? { why } : {}),
          tests: runs && TEST_WORD.test(said), checks: runs && CHECK_WORD.test(said),
        });
      }
      if (found.length || token.kind === "fence") continue;
    }
    if (token.kind === "import") {
      if (!/\.(md|mdc|txt|json|ya?ml)$/i.test(token.text) || !/^[\w./-]+$/.test(token.text) || token.text.startsWith("/")) continue;
      addPath(token, token.text, true);
      continue;
    }
    if (token.kind === "span" && !token.text.includes("/")) continue;
    // A target with no dot and no slash is usually not a link at all, as in [type](scope): summary.
    if (token.kind === "link" && (/^(#|[a-z][a-z+.-]*:)/i.test(token.text) || !/[./]/.test(token.text))) continue;
    if (token.kind === "span" && token.text.startsWith("..")) continue; // Relative to some other file.
    const candidate = pathCandidate(token.text);
    if (candidate) addPath(token, candidate, token.kind === "link");
  }
  return { paths: [...paths.values()], commands: [...commands.values()] };
}
