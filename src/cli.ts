#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { AGENT_IDS, collect, grade, githubSource, parseRepo, SourceError, toAnnotations, toMarkdown, toText, VERSION, type AgentId } from "./index.ts";
import { localSource } from "./sources/local.ts";

const HELP = `
harness-grade ${VERSION}
Checks what coding agents load from a repository's instruction files, and whether it is still true.

Usage
  harness-grade [folder]            grade a folder (default: the current one)
  harness-grade owner/repo[@ref]    grade a public GitHub repository

Options
  --agent <id>      ${AGENT_IDS.join(", ")}. Repeat it for more than one. Default: all
  --format <name>   text, json, md or github (annotations for GitHub Actions). Default: text
  --min <score>     exit with code 1 when the score is lower than this
  --all             show every finding
  -h, --help        show this help
  -v, --version     show the version

Exit codes
  0  graded          1  graded, but below --min          2  could not run

Set GITHUB_TOKEN to raise GitHub's hourly request limit. It is sent to api.github.com only.
`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      agent: { type: "string", multiple: true },
      format: { type: "string", default: "text" },
      min: { type: "string" },
      all: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  if (values.help || values.version) {
    console.log(values.help ? HELP : VERSION);
    return 0;
  }
  if (positionals.length > 1) throw new SourceError("input", "Give one folder or one owner/repo.");
  if (!["text", "json", "md", "github"].includes(values.format)) throw new SourceError("input", `Unknown format "${values.format}". Use text, json, md or github.`);
  const agents = (values.agent ?? []).flatMap((a) => a.split(",")) as AgentId[];
  const unknown = agents.find((a) => !AGENT_IDS.includes(a));
  if (unknown !== undefined) throw new SourceError("input", `Unknown agent "${unknown}". Use ${AGENT_IDS.join(", ")}.`);
  const min = values.min === undefined ? null : Number(values.min);
  if (min !== null && !(min >= 0 && min <= 100)) throw new SourceError("input", "--min needs a number from 0 to 100.");

  const target = positionals[0] ?? ".";
  const remote = existsSync(target) ? null : parseRepo(target);
  const token = process.env["GITHUB_TOKEN"];
  const source = remote ? await githubSource(remote, token ? { token } : {}) : await localSource(target);
  const report = grade(await collect(source), { agents });

  if (values.format === "json") console.log(JSON.stringify(report, null, 2));
  else if (values.format === "md") console.log(toMarkdown(report));
  else if (values.format === "github") {
    const annotations = toAnnotations(report);
    if (annotations) console.log(annotations);
    // The runner looks for commands in every line of output, and this text quotes the repository.
    const pause = randomUUID();
    console.log(`::stop-commands::${pause}\n${toText(report)}\n::${pause}::`);
    const summary = process.env["GITHUB_STEP_SUMMARY"];
    if (summary) await appendFile(summary, toMarkdown(report));
  } else console.log(toText(report, { color: Boolean(process.stdout.isTTY) && !process.env["NO_COLOR"], all: values.all }));

  if (min !== null && report.score < min) {
    console.error(`Score ${report.score} is below the minimum of ${min}.`);
    return 1;
  }
  return 0;
}

main().then(
  (code) => (process.exitCode = code),
  (error: unknown) => {
    const known = error instanceof SourceError || (error instanceof Error && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS"));
    console.error(known ? (error as Error).message : error);
    process.exitCode = 2;
  },
);
