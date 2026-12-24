export type Token = {
  /** span: inline code. fence: a line inside a code block. link: a link target. import: an @path mention. */
  kind: "span" | "fence" | "link" | "import";
  text: string;
  line: number;
  /** Language of the code block, for fence tokens. */
  lang?: string;
};

export type ScannedLine = { line: number; text: string };

export type Scan = {
  tokens: Token[];
  /** Lines outside code blocks, comments and frontmatter, with inline code blanked out. */
  prose: ScannedLine[];
  /** Raw text by line, for excerpts and context checks. Index 0 is line 1. */
  lines: string[];
};

const MAX_LINE = 4_000;
const FENCE = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})\s*([\w+-]*)/;
const LINK = /\[[^\]\n]{0,300}\]\(\s*<?([^)\s>]{1,500})/g;
const IMPORT = /(?:^|[\s(])@([^\s`"'<>(),;]{2,300})/g;

export function countLines(text: string): number {
  const trimmed = text.trimEnd();
  return trimmed ? trimmed.split("\n").length : 0;
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Frontmatter as flat key and raw value pairs. Lists on following lines are joined with commas. */
export function frontmatter(text: string): Map<string, string> | null {
  const lines = text.split(/\r?\n/, 200);
  if (lines[0]?.trim() !== "---") return null;
  const out = new Map<string, string>();
  let key = "";
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    if (raw.trim() === "---") return out;
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(raw);
    if (pair) {
      key = pair[1] ?? "";
      out.set(key, (pair[2] ?? "").trim());
    } else if (key && /^\s*-\s+\S/.test(raw)) {
      const item = raw.replace(/^\s*-\s+/, "").trim();
      const before = out.get(key);
      out.set(key, before ? `${before},${item}` : item);
    }
  }
  return null;
}

/** Pulls inline code out of a line and drops comments. Whichever of the two starts first wins. */
function takeSpans(line: string): { spans: string[]; rest: string; open: boolean } {
  const spans: string[] = [];
  let rest = "";
  let i = 0;
  while (i < line.length) {
    if (line.startsWith("<!--", i)) {
      const end = line.indexOf("-->", i + 4);
      if (end === -1) return { spans, rest, open: true };
      rest += " ";
      i = end + 3;
      continue;
    }
    if (line[i] !== "`") {
      rest += line[i];
      i++;
      continue;
    }
    let run = i;
    while (line[run] === "`") run++;
    const ticks = line.slice(i, run);
    let close = line.indexOf(ticks, run);
    while (close !== -1 && line[close + ticks.length] === "`") {
      let skip = close;
      while (line[skip] === "`") skip++;
      close = line.indexOf(ticks, skip);
    }
    if (close === -1) {
      rest += ticks;
      i = run;
      continue;
    }
    spans.push(line.slice(run, close).trim());
    rest += " ".repeat(close + ticks.length - i);
    i = close + ticks.length;
  }
  return { spans, rest, open: false };
}

export function scan(text: string): Scan {
  const lines = text.split(/\r?\n/);
  const tokens: Token[] = [];
  const prose: ScannedLine[] = [];
  let start = 0;
  if (frontmatter(text)) {
    start = 1;
    while (start < lines.length && lines[start]?.trim() !== "---") start++;
    start++;
  }
  let fence: { mark: string; lang: string } | null = null;
  let comment = false;
  for (let i = start; i < lines.length; i++) {
    const line = i + 1;
    let raw = (lines[i] ?? "").slice(0, MAX_LINE);
    if (fence) {
      const close = raw.trim();
      if (close.startsWith(fence.mark) && close.replaceAll(fence.mark[0] ?? "`", "") === "") {
        fence = null;
      } else {
        tokens.push({ kind: "fence", text: raw.trim(), line, lang: fence.lang });
      }
      continue;
    }
    if (comment) {
      const end = raw.indexOf("-->");
      if (end === -1) continue;
      raw = raw.slice(end + 3);
      comment = false;
    }
    const open = FENCE.exec(raw);
    // ```npm test``` on one line is inline code, not the start of a block.
    if (open?.[1] && !(open[1].startsWith("`") && raw.slice(open[0].length).includes("`"))) {
      fence = { mark: open[1], lang: (open[2] ?? "").toLowerCase() };
      continue;
    }
    const { spans, rest: plain, open: unclosed } = takeSpans(raw);
    for (const span of spans) if (span) tokens.push({ kind: "span", text: span, line });
    comment = unclosed;
    for (const m of plain.matchAll(LINK)) if (m[1]) tokens.push({ kind: "link", text: m[1], line });
    for (const m of plain.matchAll(IMPORT)) {
      const target = (m[1] ?? "").replace(/[.:!?]+$/, "");
      if (target) tokens.push({ kind: "import", text: target, line });
    }
    if (plain.trim()) prose.push({ line, text: plain });
  }
  return { tokens, prose, lines };
}
