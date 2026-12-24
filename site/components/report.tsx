import { agreement, AGENT_NAMES, CITATIONS, DIMENSIONS, plain, tokens, type AgentReport, type DimensionId, type Report } from "@engine";

const blob = (report: Report, file: string, line?: number) =>
  report.source.url && report.source.commit
    ? `${report.source.url}/blob/${report.source.commit}/${file.split("/").map(encodeURIComponent).join("/")}${line ? `?plain=1#L${line}` : ""}`
    : undefined;

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-CA")} ${n === 1 ? one : many}`;

function sentence(report: Report): string {
  const { paths, commands } = report.counts;
  const checked = paths.ok + paths.broken + commands.ok + commands.broken;
  const broken = paths.broken + commands.broken;
  if (!report.agents.some((a) => a.load.loaded.length)) return "No agent loads any instructions from the root of this repository.";
  if (!checked) return "Nothing in the instructions could be checked against the repository.";
  return `${count(checked, "path or command", "paths and commands")} checked against the code. ${broken ? `${broken} ${broken === 1 ? "does" : "do"} not exist.` : paths.suspect + commands.suspect ? `${paths.suspect + commands.suspect} more ${paths.suspect + commands.suspect === 1 ? "is" : "are"} worth a look.` : "All of them exist."}`;
}

function Agent({ data, max }: { data: AgentReport; max: number }) {
  const { load } = data;
  const name = AGENT_NAMES[data.agent];
  const share = (bytes: number) => `${(100 * bytes) / max}%`;
  return (
    <li className="agent">
      <div className="who">
        {name}
        <span>{load.loaded.length ? `${data.letter} ${data.score}` : "Not set up"}</span>
      </div>
      <div>
        <div className="bar" aria-hidden="true">
          {load.loaded.length ? load.loaded.map((f) => <i key={f.path} style={{ width: share(f.keptBytes) }} />) : <i className="none" />}
          {load.loaded.filter((f) => f.keptBytes < f.bytes).map((f) => <i key={`${f.path}-lost`} className="lost" style={{ width: share(f.bytes - f.keptBytes) }} />)}
        </div>
      </div>
      <p className="files" style={{ gridColumn: "-2 / -1" }}>
        {load.loaded.length ? (
          <>
            {load.loaded.slice(0, 5).map((f) => <code key={f.path}>{plain(f.path)}</code>)}
            {load.loaded.length > 5 && <span>and {load.loaded.length - 5} more</span>}
            <span>{count(load.lines, "line")}, about {tokens(load.bytes)} tokens</span>
          </>
        ) : <span>Loads nothing</span>}
      </p>
      {load.skipped.length > 0 && (
        <ul className="skips">
          {load.skipped.slice(0, 3).map((s) => <li key={s.path}>{plain(s.reason)}{s.fromLine ? ` It stops at line ${s.fromLine}.` : ""}</li>)}
          {load.skipped.length > 3 && <li>and {load.skipped.length - 3} more like this</li>}
        </ul>
      )}
    </li>
  );
}

type Item = Report["findings"][number];

function Mark({ report, item }: { report: Report; item: Item }) {
  const href = item.file ? blob(report, item.file, item.line) : undefined;
  const at = item.file ? `${plain(item.file)}${item.line ? `:${item.line}` : ""}` : "";
  const only = item.agents.length < report.agents.length ? ` Affects ${item.agents.map((a) => AGENT_NAMES[a]).join(" and ")}.` : "";
  return (
    <li className={`mark ${item.level}`}>
      <svg viewBox="0 0 24 24" role="img" aria-label={item.level === "fail" ? "Wrong" : "Could be better"}>
        {item.level === "fail" ? <path d="M5 5.5c4 4.200 9 9.300 14 13.500M19 4.500C14.500 9 9.500 14 5 19.500" /> : <path d="M3 14c2.500-4.500 4.500-4.500 6.500-1s4 3.500 6.500-1 3.500-4 5-3" />}
      </svg>
      <div>
        <h4>{plain(item.title)}</h4>
        {at && (
          <div className="src">
            {href ? <a className="at mono" href={href} target="_blank" rel="noreferrer">{at}</a> : <span className="at mono">{at}</span>}
            {item.excerpt && <code><span className="line">{plain(item.excerpt)}</span></code>}
          </div>
        )}
        <p>
          {plain(item.fix)}{only}{" "}
          {item.source && <a href={CITATIONS[item.source].url} target="_blank" rel="noreferrer">Why this counts<span className="sr">: {CITATIONS[item.source].title}</span></a>}
        </p>
      </div>
    </li>
  );
}

export function ReportView({ report }: { report: Report }) {
  const max = Math.max(1, ...report.agents.map((a) => a.load.loaded.reduce((sum, f) => sum + f.bytes, 0)));
  const first = report.findings.slice(0, 6);
  const rest = report.findings.slice(6);
  const { paths, commands } = report.counts;
  return (
    <>
      <div className="part">
        <h3>What each agent reads</h3>
        <p>At the start of a session in the root folder, before you type anything. Bars share one scale, and hatching is text the agent never sees.</p>
        <ul className="agents">{report.agents.map((a) => <Agent key={a.agent} data={a} max={max} />)}</ul>
      </div>

      <div className="part">
        <h3>What to fix</h3>
        {report.findings.length ? <ul className="marks">{first.map((f, i) => <Mark key={i} report={report} item={f} />)}</ul> : <p className="clean">Every check passed.</p>}
        {rest.length > 0 && (
          <details className="foot-note">
            <summary>Show {count(rest.length, "more finding")}</summary>
            <ul className="marks">{rest.map((f, i) => <Mark key={i} report={report} item={f} />)}</ul>
          </details>
        )}
        {report.elsewhere.length > 0 && (
          <details className="foot-note">
            <summary>{count(report.elsewhere.length, "more reference")} worth a look (not scored)</summary>
            <ul className="marks">{report.elsewhere.slice(0, 40).map((f, i) => <Mark key={i} report={report} item={{ ...f, agents: report.agents.map((a) => a.agent) }} />)}</ul>
          </details>
        )}
      </div>

      <div className="part">
        <h3>How the points fall</h3>
        <table className="score">
          <thead>
            <tr><th scope="col"><span className="sr">Question</span></th>{report.agents.map((a) => <th key={a.agent} scope="col">{AGENT_NAMES[a.agent]}</th>)}</tr>
          </thead>
          <tbody>
            {(Object.keys(DIMENSIONS) as DimensionId[]).map((id) => (
              <tr key={id}>
                <th scope="row">{DIMENSIONS[id].label}<small>{DIMENSIONS[id].asks}</small></th>
                {report.agents.map((a) => {
                  const d = a.dimensions.find((x) => x.id === id);
                  return <td key={a.agent} className={d && d.earned / d.weight < 0.6 ? "low" : undefined}>{d ? `${Math.round(d.earned)}/${d.weight}` : "n/a"}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="foot-note">
          {paths.unchecked + commands.unchecked > 0 && `${count(paths.unchecked + commands.unchecked, "reference was", "references were")} ambiguous, so they were left out instead of guessed at. `}
          {plain(report.limits.join(" "))}
        </p>
      </div>
    </>
  );
}

export function Summary({ report, children }: { report: Report; children?: React.ReactNode }) {
  const { source } = report;
  return (
    <div className="summary">
      <div className="grade">
        <svg viewBox="0 0 168 150" aria-hidden="true" key={`${source.label}${source.commit}`}>
          <path className="ring" pathLength={1} d="M118 14C74 1 21 22 12 66s36 74 84 70 70-46 59-83S98 6 58 20" />
        </svg>
        <b><span className="sr">Grade </span>{report.letter}</b>
      </div>
      <div>
        <h2>{plain(source.label)} <span className="mute" style={{ fontWeight: 500 }}>{report.score}/100</span></h2>
        <p>{plain(agreement(report).text)}</p>
        <p className="mute">{sentence(report)}</p>
        {children}
      </div>
    </div>
  );
}
