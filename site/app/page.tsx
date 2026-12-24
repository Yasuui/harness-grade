import type { Report } from "@engine";
import { Grader } from "@/components/grader";
import example from "@/data/example.json";

const REPO = "https://github.com/Yasuui/harness-grade";

export default function Page() {
  return (
    <>
      <header className="wrap top">
        <a className="name" href="/">harness-grade</a>
        <nav aria-label="Main"><a href="#how">How it works</a><a href={REPO}>GitHub</a></nav>
      </header>
      <main>
        <div className="wrap hero">
          <h1>What do your agents actually read?</h1>
          <p className="lead">Paste a public repo. See whether Claude Code, Codex and Antigravity get the same instructions, and which lines are no longer true.</p>
          <Grader example={example as Report} />
        </div>
        <div className="wrap about" id="how">
          <section>
            <h2>Why it matters</h2>
            <div>
              <p>Agents do what these files say, even when the file is wrong. In an <a href="https://arxiv.org/abs/2610.30571">October 2026 study</a> of Claude Code and Codex on 40 small test projects, 90% of choices followed an outdated instruction instead of the code in front of them.</p>
              <p>And they do not all read the same thing. In 25 of 119 well-known public repos, at least one of the three agents gets nothing, misses a file or loses the end of one.</p>
            </div>
          </section>
          <section>
            <h2>Who it is for</h2>
            <div>
              <p>Teams and open-source projects where people use different coding agents on one repo. If everyone uses Claude Code, its own <code>/doctor prompt-audit</code> goes deeper.</p>
              <p>No model is involved, so the same commit always gets the same answer. The check runs in this browser tab: it asks GitHub for the files, and nothing goes to a server of ours. A good grade means the instructions arrive and are true. It does not promise better code.</p>
            </div>
          </section>
          <section>
            <h2>Run it on every pull request</h2>
            <div>
              <p>The same engine is a command-line tool and a GitHub Action, so instructions cannot go stale without someone noticing. It works on private repos too, because it reads the folder in front of it.</p>
              <pre tabIndex={0} aria-label="Install commands"><code>{`npx github:Yasuui/harness-grade .\nnpx github:Yasuui/harness-grade . --min 80`}</code></pre>
              <p><a href={`${REPO}/blob/main/docs/RUBRIC.md`}>Read the full rubric</a> or <a href={`${REPO}/blob/main/docs/CALIBRATION.md`}>see how often it is wrong</a>.</p>
            </div>
          </section>
        </div>
      </main>
      <footer className="wrap end">
        <span>Built by <a href="https://diriye.ca">Yonis Diriye</a>.</span>
        <a href={REPO}>Source, MIT licence</a>
        <a href={`${REPO}/issues`}>Report a wrong finding</a>
      </footer>
    </>
  );
}
