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
          <p className="lead">Paste a public repo. See which instructions Claude Code, Codex and Antigravity load, where they get cut off, and which lines are no longer true.</p>
          <Grader example={example as Report} />
        </div>
        <div className="wrap about" id="how">
          <section>
            <h2>It checks facts, not style</h2>
            <div>
              <p>Each agent follows its own rules about which files it loads and how much of them it keeps. harness-grade applies those published rules to the repo&rsquo;s file list, then looks up every path and command the instructions name.</p>
              <p>No model is involved, so the same commit always gets the same grade. The audit runs in this browser tab: it asks GitHub for the files, and nothing goes to a server of ours.</p>
            </div>
          </section>
          <section>
            <h2>What a good grade does not mean</h2>
            <div>
              <p>It does not mean the agent will do better work. A <a href="https://arxiv.org/abs/2602.11988">2026 study from ETH Z&uuml;rich</a> found that context files bring small gains at best, and make every run cost more. That is why long files lose points here, and why nothing is awarded for simply having more to say.</p>
              <p>What the grade does tell you: the instructions arrive, they are true, they are short, and something other than the agent checks the result.</p>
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
