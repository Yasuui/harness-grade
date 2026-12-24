import { CITATIONS } from "./citations.ts";
import { CHECK_LABELS, DIMENSIONS, tokens } from "./grade.ts";
import { AGENT_NAMES, type Report } from "./types.ts";

/** Repository text is untrusted. Control characters could rewrite a terminal or reorder a line, so they are dropped. */
export function plain(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, " ");
}

/** The one question the report answers first: does every agent get the same, whole instructions? */
export function agreement(report: Report): { same: boolean; text: string } {
  const list = (items: string[]) => (items.length > 2 ? `${items.length} files` : items.join(" and "));
  const gaps = new Map<string, { names: string[]; one: string; many: string }>();
  const note = (name: string, one: string, many: string) => {
    const gap = gaps.get(one) ?? { names: [], one, many };
    gap.names.push(name);
    gaps.set(one, gap);
  };
  for (const { agent, load } of report.agents) {
    const name = AGENT_NAMES[agent];
    const loaded = new Set(load.loaded.map((f) => f.path));
    const cut = load.skipped.filter((s) => loaded.has(s.path)).map((s) => s.path);
    const missed = load.skipped.filter((s) => !loaded.has(s.path)).map((s) => s.path);
    if (!loaded.size) note(name, "gets nothing", "get nothing");
    else {
      if (cut.length) note(name, `loses the end of ${list(cut)}`, `lose the end of ${list(cut)}`);
      if (missed.length) note(name, `does not see ${list(missed)}`, `do not see ${list(missed)}`);
    }
  }
  if (!gaps.size) return { same: true, text: report.agents.length > 1 ? "Every agent gets the full instructions." : "It gets the full instructions." };
  const said = [...gaps.values()].map(({ names, one, many }) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)} ${many}` : `${names[0]} ${one}`));
  return { same: false, text: `${said.join(". ")}.` };
}

const at = (f: { file?: string; line?: number }) => (f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "");

export function toText(report: Report, options: { color?: boolean; all?: boolean } = {}): string {
  const paint = (code: string, s: string) => (options.color ? `\u001b[${code}m${s}\u001b[0m` : s);
  const out: string[] = [];
  const { source } = report;
  out.push("", `  ${paint("1", plain(source.label))}${source.commit ? paint("2", ` at ${source.commit.slice(0, 7)}`) : ""}`, `  ${paint("1", `${report.letter}  ${report.score}/100`)}  ${plain(agreement(report).text)}`, "");
  for (const a of report.agents) {
    const cut = a.load.loaded.some((f) => f.keptBytes < f.bytes) ? ", cut short" : "";
    const what = a.load.loaded.length ? `${a.load.loaded.map((f) => plain(f.path)).slice(0, 4).join(", ")}${a.load.loaded.length > 4 ? ` +${a.load.loaded.length - 4}` : ""} (${a.load.lines} lines, ~${tokens(a.load.bytes)} tokens${cut})` : "nothing";
    out.push(`  ${AGENT_NAMES[a.agent].padEnd(12)} ${a.letter.padEnd(2)} ${String(a.score).padStart(3)}  loads ${what}`);
  }
  const shown = options.all ? report.findings : report.findings.slice(0, 12);
  if (shown.length) out.push("", `  ${paint("1", "Fix first")}`);
  for (const f of shown) {
    const mark = f.level === "fail" ? paint("31", "x") : paint("33", "!");
    const who = f.agents.length < report.agents.length ? paint("2", `  [${f.agents.map((a) => AGENT_NAMES[a]).join(", ")}]`) : "";
    out.push(`  ${mark} ${plain(f.title)}${who}`);
    if (f.file) out.push(paint("2", `      ${plain(at(f))}${f.excerpt ? `  ${plain(f.excerpt)}` : ""}`));
    out.push(`      ${plain(f.fix)}`);
  }
  if (shown.length < report.findings.length) out.push(`    and ${report.findings.length - shown.length} more. Use --all to see them.`);
  if (!report.findings.length) out.push("", "  Nothing to fix.");
  if (report.elsewhere.length) {
    out.push("", `  ${report.elsewhere.length} more reference${report.elsewhere.length === 1 ? "" : "s"} worth a look (not scored)`);
    for (const f of options.all ? report.elsewhere : report.elsewhere.slice(0, 4)) out.push(paint("2", `      ${plain(at(f))}  ${plain(f.title)}`));
  }
  const { paths, commands } = report.counts;
  out.push("", paint("2", `  Checked ${paths.ok + paths.broken} paths and ${commands.ok + commands.broken} commands. Left ${paths.unchecked + commands.unchecked} alone because they were ambiguous.`));
  for (const limit of report.limits) out.push(paint("2", `  ${plain(limit)}`));
  out.push("");
  return out.join("\n");
}

const cell = (s: string) => plain(s).replace(/\|/g, "\\|");
/** Inline code that stays closed whatever the repository text contains. */
function code(s: string): string {
  const text = plain(s);
  const run = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = "`".repeat(run + 1);
  return run ? `${ticks} ${text} ${ticks}` : `${ticks}${text}${ticks}`;
}

export function toMarkdown(report: Report): string {
  const { source } = report;
  const out = [
    `## harness-grade: ${report.letter} (${report.score}/100)`,
    "",
    `${code(source.label)}${source.commit ? ` at ${code(source.commit.slice(0, 7))}` : ""}, rubric v${report.tool.rubric}`,
    "",
    cell(agreement(report).text),
    "",
    `| Agent | Grade | ${Object.values(DIMENSIONS).map((d) => d.label).join(" | ")} | Loads |`,
    `| --- | --- | ${Object.keys(DIMENSIONS).map(() => "---").join(" | ")} | --- |`,
    ...report.agents.map((a) => {
      const cells = Object.keys(DIMENSIONS).map((id) => {
        const d = a.dimensions.find((x) => x.id === id);
        return d ? `${Math.round(d.earned)}/${d.weight}` : "n/a";
      });
      return `| ${AGENT_NAMES[a.agent]} | ${a.letter} ${a.score} | ${cells.join(" | ")} | ${cell(a.load.loaded.map((f) => f.path).slice(0, 4).join(", ") || "nothing")} (${a.load.lines} lines) |`;
    }),
    "",
  ];
  if (report.findings.length) out.push("### Fix first", "");
  for (const f of report.findings.slice(0, 40)) {
    out.push(`- ${f.level === "fail" ? "**Fail**" : "Warn"} ${code(f.title)}${f.file ? ` in ${code(at(f))}` : ""}. ${plain(f.fix)}${f.source ? ` ([source](${CITATIONS[f.source].url}))` : ""}`);
  }
  if (report.elsewhere.length) out.push("", `${report.elsewhere.length} more reference${report.elsewhere.length === 1 ? " is" : "s are"} worth a look and not scored.`);
  if (report.limits.length) out.push("", ...report.limits.map((l) => `Note: ${plain(l)}`));
  return `${out.join("\n")}\n`;
}

/** GitHub Actions annotations, which show up on the lines of a pull request. */
export function toAnnotations(report: Report): string {
  const data = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const prop = (s: string) => data(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
  return report.findings
    .slice(0, 50)
    .map((f) => {
      const where = [f.file ? `file=${prop(f.file)}` : "", f.line ? `line=${f.line}` : "", `title=${prop(CHECK_LABELS[f.check])}`].filter(Boolean).join(",");
      return `::${f.level === "fail" ? "error" : "warning"} ${where}::${data(plain(`${f.title}. ${f.fix}`))}`;
    })
    .join("\n");
}

