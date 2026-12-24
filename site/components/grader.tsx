"use client";

import { collect, githubSource, grade, parseRepo, SourceError, toMarkdown, type Report } from "@engine";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ReportView, Summary } from "./report";

const TRY = ["supabase/supabase", "openai/openai-agents-python", "Yasuui/harness-grade"];

type State = { report: Report; example: boolean; busy: boolean; problem: string };

export function Grader({ example }: { example: Report }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<State>({ report: example, example: true, busy: false, problem: "" });
  const [note, setNote] = useState("");
  const running = useRef<AbortController | null>(null);
  const result = useRef<HTMLDivElement>(null);

  const run = useCallback(async (input: string, push = true) => {
    const ref = parseRepo(input);
    if (!ref) {
      setState((s) => ({ ...s, problem: "That does not look like a GitHub repository. Try owner/name, such as vercel/next.js." }));
      return;
    }
    running.current?.abort();
    const mine = new AbortController();
    running.current = mine;
    setNote("");
    setState((s) => ({ ...s, busy: true, problem: "" }));
    try {
      const report = grade(await collect(await githubSource(ref, { signal: mine.signal })));
      if (mine.signal.aborted) return;
      setState({ report, example: false, busy: false, problem: "" });
      const query = new URLSearchParams({ repo: `${ref.owner}/${ref.repo}${ref.ref ? `@${ref.ref}` : ""}` });
      if (push) history.pushState(null, "", `?${query}`);
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      requestAnimationFrame(() => {
        result.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
        result.current?.focus({ preventScroll: true });
      });
    } catch (error) {
      if (mine.signal.aborted) return;
      setState((s) => ({ ...s, busy: false, problem: error instanceof SourceError ? error.message : "Something went wrong while grading. Try again in a moment." }));
    }
  }, []);

  useEffect(() => {
    const fromUrl = () => {
      const repo = new URLSearchParams(location.search).get("repo");
      if (repo) {
        setText(repo);
        void run(repo, false);
      } else {
        running.current?.abort();
        setState({ report: example, example: true, busy: false, problem: "" });
      }
    };
    if (location.search) fromUrl();
    addEventListener("popstate", fromUrl);
    return () => {
      removeEventListener("popstate", fromUrl);
      running.current?.abort();
    };
  }, [example, run]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(text);
  };
  const copy = (value: string, done: string) =>
    navigator.clipboard.writeText(value).then(() => setNote(done), () => setNote("Your browser blocked the copy."));

  const { report } = state;
  const permalink = () => `${location.origin}/?${new URLSearchParams({ repo: `${report.source.label}@${report.source.commit ?? "HEAD"}` })}`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `harness-grade-${report.source.label.replace("/", "-")}.json` });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <form className="ask" onSubmit={submit} role="search" aria-label="Grade a repository">
        <label className="sr" htmlFor="repo">Public GitHub repository</label>
        <input id="repo" name="repo" value={text} onChange={(e) => setText(e.target.value)} placeholder="owner/repository" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" aria-describedby="problem" />
        <button className="go" disabled={state.busy}>{state.busy ? "Reading" : "Grade it"}</button>
      </form>
      <p id="problem" className="problem" role="alert" hidden={!state.problem}>{state.problem}</p>
      <div className="tries">
        <span>Or try</span>
        {TRY.map((repo) => <button key={repo} type="button" onClick={() => { setText(repo); void run(repo); }}>{repo}</button>)}
      </div>

      <div className="report" ref={result} tabIndex={-1} aria-busy={state.busy} aria-label={`Report for ${report.source.label}`} role="region">
        <Summary report={report}>
          <div className="acts">
            {state.example && <span className="mute" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>Example, saved at commit {report.source.commit?.slice(0, 7)}</span>}
            <button className="act" type="button" onClick={() => void copy(permalink(), "Link copied.")}>Copy link</button>
            <button className="act" type="button" onClick={() => void copy(toMarkdown(report), "Markdown copied.")}>Copy as Markdown</button>
            <button className="act" type="button" onClick={download}>Download JSON</button>
            <span role="status" className="mute" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>{note}</span>
          </div>
        </Summary>
        <ReportView report={report} />
      </div>
    </>
  );
}
