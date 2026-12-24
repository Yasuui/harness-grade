import { followLink, importsOf, includesByLine, textOf } from "./collect.ts";
import { byteLength, countLines, frontmatter } from "./markdown.ts";
import { baseOf, dirOf } from "./paths.ts";
import type { AgentId, AgentLoad, LoadedFile, Snapshot } from "./types.ts";

/** Codex stops adding instructions here by default (project_doc_max_bytes). */
export const CODEX_CAP = 32 * 1024;
/** Antigravity truncates each rule file here, after expanding its includes. */
export const ANTIGRAVITY_CAP = 24_000;
const IMPORT_HOPS = 4;

const filled = (snapshot: Snapshot, path: string) => Boolean(textOf(snapshot, path)?.trim());

function load(path: string, how: LoadedFile["how"], text: string): LoadedFile {
  const bytes = byteLength(text);
  const lines = countLines(text);
  return { path, how, lines, bytes, keptBytes: bytes, keptLines: lines };
}

/** Keeps only the first `bytes` bytes, the way an agent with a limit does. */
function cutAt(file: LoadedFile, text: string, bytes: number): void {
  if (file.bytes <= bytes) return;
  file.keptBytes = bytes;
  file.keptLines = Math.min(file.lines, lineAtByte(text, bytes) - 1);
}

function finish(agent: AgentId, part: Pick<AgentLoad, "loaded" | "skipped" | "onDemand">): AgentLoad {
  return {
    agent,
    ...part,
    // Whole files, even when one is cut: losing the end of a file does not make it lean.
    lines: part.loaded.reduce((sum, f) => sum + f.lines, 0),
    bytes: part.loaded.reduce((sum, f) => sum + f.keptBytes, 0),
  };
}

/** Line that holds a given byte offset, starting from 1. */
function lineAtByte(text: string, offset: number): number {
  const bytes = new TextEncoder().encode(text);
  let line = 1;
  for (let i = 0; i < offset && i < bytes.length; i++) if (bytes[i] === 10) line++;
  return line;
}

/** What to write after @ in one root file to import another. */
function importFrom(from: string, target: string): string {
  if (dirOf(from) === dirOf(target)) return baseOf(target);
  return dirOf(from) ? `../${target}` : target;
}

function claude(snapshot: Snapshot): AgentLoad {
  const loaded: LoadedFile[] = [];
  const skipped: AgentLoad["skipped"] = [];
  const onDemand: string[] = [];
  const seen = new Set<string>();

  const add = (path: string, how: LoadedFile["how"], hop = 0): void => {
    const real = followLink(snapshot, path);
    const text = snapshot.files.get(real);
    if (seen.has(real) || text === undefined || !text.trim()) return;
    seen.add(real);
    loaded.push(load(path, how, text));
    if (hop < IMPORT_HOPS) for (const target of importsOf(real, text)) add(target, "import", hop + 1);
  };

  const own = ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"].filter((p) => filled(snapshot, p));
  const shared = ["AGENTS.md", ".claude/AGENTS.md"].filter((p) => filled(snapshot, p));
  for (const path of own.length ? own : shared) add(path, "entry");
  if (own.length) {
    for (const path of shared) {
      if (seen.has(followLink(snapshot, path))) continue;
      const copy = own.some((p) => textOf(snapshot, p)?.trim() === textOf(snapshot, path)?.trim());
      if (copy) continue;
      skipped.push({
        path,
        reason: `Claude Code reads ${own.join(" and ")} instead of ${path}, and nothing imports it.`,
        fix: `Add a line with @${importFrom(own[0] ?? "", path)} to ${own[0]}, or delete ${own[0]} if ${path} covers it.`,
        source: "claude-memory",
      });
    }
  }
  for (const path of snapshot.paths) {
    if (/^\.claude\/rules\/.+\.md$/.test(path)) {
      if (frontmatter(textOf(snapshot, path) ?? "")?.get("paths")) onDemand.push(path);
      else add(path, "rule");
    } else if (/\/(CLAUDE|AGENTS)\.md$/.test(path) && !path.startsWith(".claude/") && snapshot.files.has(followLink(snapshot, path))) {
      onDemand.push(path);
    } else if (/^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(path)) {
      onDemand.push(path);
    }
  }
  return finish("claude", { loaded, skipped, onDemand });
}

function codex(snapshot: Snapshot): AgentLoad {
  const loaded: LoadedFile[] = [];
  const skipped: AgentLoad["skipped"] = [];
  const entry = ["AGENTS.override.md", "AGENTS.md"].find((p) => filled(snapshot, p));
  if (entry) {
    const text = textOf(snapshot, entry) ?? "";
    const file = load(entry, "entry", text);
    if (file.bytes > CODEX_CAP) {
      cutAt(file, text, CODEX_CAP);
      skipped.push({
        path: entry,
        fromLine: lineAtByte(text, CODEX_CAP),
        reason: `Codex stops at 32 KiB by default. ${entry} is ${file.bytes.toLocaleString("en-CA")} bytes, so the last ${(file.bytes - CODEX_CAP).toLocaleString("en-CA")} are cut.`,
        fix: "Move detail into files that AGENTS.md links to, or into AGENTS.md files in subdirectories.",
        source: "codex-agents-md",
      });
    }
    loaded.push(file);
  } else if (filled(snapshot, "CLAUDE.md")) {
    skipped.push({
      path: "CLAUDE.md",
      reason: "Codex looks for AGENTS.md. It does not read CLAUDE.md unless each user configures that name.",
      fix: "Move the shared instructions to AGENTS.md and put @AGENTS.md in CLAUDE.md.",
      source: "codex-agents-md",
    });
  }
  const onDemand = snapshot.paths.filter(
    (p) => (/\/AGENTS(\.override)?\.md$/.test(p) && !p.startsWith(".claude/") && snapshot.files.has(followLink(snapshot, p))) || /^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(p),
  );
  return finish("codex", { loaded, skipped, onDemand });
}

function antigravity(snapshot: Snapshot): AgentLoad {
  const loaded: LoadedFile[] = [];
  const skipped: AgentLoad["skipped"] = [];
  const onDemand: string[] = [];
  const seen = new Map<string, LoadedFile>();

  const add = (path: string, how: LoadedFile["how"]): void => {
    const real = followLink(snapshot, path);
    const text = snapshot.files.get(real);
    if (seen.has(real) || !text?.trim()) return;
    // Includes are expanded in place, so they count against the limit of the file that includes them.
    const byLine = new Map<number, { path: string; target: string }[]>();
    const sizes = new Map<string, number>();
    const file = load(path, how, text);
    let total = file.bytes;
    for (const { line, target: path } of includesByLine(real, text)) {
      const target = followLink(snapshot, path);
      const body = snapshot.files.get(target);
      if (body === undefined) continue;
      const size = sizes.get(target) ?? byteLength(body);
      sizes.set(target, size);
      total += size;
      byLine.set(line, [...(byLine.get(line) ?? []), { path, target }]);
    }
    loaded.push(file);
    seen.set(real, file);

    let room = ANTIGRAVITY_CAP;
    const expand = (line: number): void => {
      for (const { path, target } of byLine.get(line) ?? []) {
        const allowed = room;
        room -= Math.min(room, sizes.get(target) ?? 0);
        const before = seen.get(target);
        // Two files can include the same one. The agent has the longer of the two copies.
        if (before && before.keptBytes >= Math.min(allowed, before.bytes)) continue;
        const body = snapshot.files.get(target) ?? "";
        const extra = load(path, "import", body);
        cutAt(extra, body, allowed);
        if (before) Object.assign(before, { keptBytes: extra.keptBytes, keptLines: extra.keptLines });
        else {
          seen.set(target, extra);
          loaded.push(extra);
        }
      }
    };
    if (total <= ANTIGRAVITY_CAP) {
      for (const line of byLine.keys()) expand(line);
      return;
    }
    const lines = text.split("\n");
    file.keptBytes = 0;
    let whole = 0;
    for (const [i, line] of lines.entries()) {
      const size = byteLength(line) + (i < lines.length - 1 ? 1 : 0);
      const kept = Math.min(size, room);
      file.keptBytes += kept;
      room -= kept;
      if (kept === size && whole === i) whole++;
      expand(i + 1);
    }
    file.keptLines = Math.min(file.lines, whole);
    skipped.push({
      path,
      ...(file.keptLines < file.lines ? { fromLine: file.keptLines + 1 } : {}),
      reason: `Antigravity cuts a rule file at 24,000 bytes. ${path} is ${total.toLocaleString("en-CA")}${byLine.size ? " with its includes" : ""}.`,
      fix: "Split it: keep the shared part short and move the rest to rule files with a glob or model_decision trigger.",
      source: "antigravity-rules",
    });
  };

  for (const path of ["AGENTS.md", "GEMINI.md", ".agents/AGENTS.md", ".agents/GEMINI.md"]) add(path, "entry");
  for (const path of snapshot.paths) {
    if (/^\.agents?\/rules\/[^/]+\.md$/.test(path)) {
      const meta = frontmatter(textOf(snapshot, path) ?? "");
      const trigger = meta?.get("trigger")?.replace(/^["']|["']$/g, "") ?? "";
      if (trigger === "always_on") add(path, "rule");
      else if (/^(model_decision|glob|manual)$/.test(trigger)) onDemand.push(path);
      else if (snapshot.files.has(followLink(snapshot, path))) {
        skipped.push({
          path,
          reason: `Antigravity silently drops this rule because it has no ${meta ? "valid trigger" : "frontmatter"}.`,
          fix: "Start the file with frontmatter that sets trigger to always_on, glob, model_decision or manual.",
          source: "antigravity-rules",
        });
      }
    } else if ((/\/(AGENTS|GEMINI)\.md$/.test(path) && !/^\.(agents|claude)\//.test(path) && snapshot.files.has(followLink(snapshot, path))) || /^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(path)) {
      onDemand.push(path);
    }
  }
  if (!loaded.length && filled(snapshot, "CLAUDE.md")) {
    skipped.push({
      path: "CLAUDE.md",
      reason: "Antigravity's docs list AGENTS.md and GEMINI.md as rule files, not CLAUDE.md.",
      fix: "Move the shared instructions to AGENTS.md and put @AGENTS.md in CLAUDE.md.",
      source: "antigravity-rules",
    });
  }
  return finish("antigravity", { loaded, skipped, onDemand });
}

/** Works out what each agent has in context at the start of a session in the repository root. */
export function simulateLoad(snapshot: Snapshot, agent: AgentId): AgentLoad {
  if (agent === "claude") return claude(snapshot);
  if (agent === "codex") return codex(snapshot);
  return antigravity(snapshot);
}
