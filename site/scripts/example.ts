/** Grades one public repository and saves the report that the page shows before anyone types. */
import { writeFileSync } from "node:fs";
import { collect, githubSource, grade, parseRepo } from "../../src/index.ts";

const ref = parseRepo(process.argv[2] ?? "vercel/next.js");
if (!ref) throw new Error("Give an owner/repo.");
const report = grade(await collect(await githubSource(ref)));
writeFileSync(new URL("../data/example.json", import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
console.log(report.source.label, report.source.commit, report.letter, report.score);
