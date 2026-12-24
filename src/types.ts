export const AGENT_IDS = ["claude", "codex", "antigravity"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export const AGENT_NAMES: Record<AgentId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};

/** Everything the engine knows about a repository. Building one is the only step that does I/O. */
export type Snapshot = {
  label: string;
  url?: string;
  commit?: string;
  /** Every file path in the repository, with forward slashes. */
  paths: readonly string[];
  /** Contents of the files that were read. A path that was not read is absent. */
  files: ReadonlyMap<string, string>;
  /** Symbolic links, as link path to the path it points at inside the repository. */
  links: ReadonlyMap<string, string>;
  /** Set when the listing or the reads are known to be incomplete, with the reason. */
  incomplete?: string;
  /** True when `paths` is not every file, so a path that is absent proves nothing. */
  partial?: boolean;
};

export type LoadedFile = {
  path: string;
  how: "entry" | "import" | "rule";
  lines: number;
  bytes: number;
  /** Bytes of the file that the agent keeps. Lower than `bytes` when the agent cuts it off. */
  keptBytes: number;
  /** Whole lines that the agent keeps. A line cut in the middle does not count. */
  keptLines: number;
};

export type SkippedFile = {
  path: string;
  reason: string;
  fix: string;
  source: SourceId;
  /** First line the agent does not see, for a file that is cut off part way. */
  fromLine?: number;
};

/** What one agent has in context when a session starts at the repository root. */
export type AgentLoad = {
  agent: AgentId;
  loaded: LoadedFile[];
  skipped: SkippedFile[];
  /** Files the agent opens later, when it works in a matching directory or calls a skill. */
  onDemand: string[];
  lines: number;
  bytes: number;
};

export type SourceId =
  | "claude-memory"
  | "claude-settings"
  | "codex-agents-md"
  | "antigravity-rules"
  | "openai-harness"
  | "eth-agents-md";

export type Finding = {
  check: CheckId;
  level: "fail" | "warn";
  title: string;
  file?: string;
  line?: number;
  excerpt?: string;
  fix: string;
  source?: SourceId;
};

export type DimensionId = "loads" | "true" | "lean" | "verified" | "guarded";

export type CheckId =
  | "loads.entry"
  | "loads.shared"
  | "loads.whole"
  | "true.paths"
  | "true.commands"
  | "lean.size"
  | "lean.repeats"
  | "verified.test"
  | "verified.static"
  | "verified.ci"
  | "guarded.stated"
  | "guarded.enforced";

export type CheckResult = {
  id: CheckId;
  /** Share of the check's points that were earned, 0 to 1. Null when the check does not apply. */
  earned: number | null;
  note: string;
  findings: Finding[];
};

export type AgentReport = {
  agent: AgentId;
  score: number;
  letter: string;
  load: AgentLoad;
  dimensions: { id: DimensionId; earned: number; weight: number }[];
  checks: CheckResult[];
};

export type Report = {
  tool: { name: "harness-grade"; version: string; rubric: number };
  source: { label: string; url?: string; commit?: string };
  score: number;
  letter: string;
  agents: AgentReport[];
  /** Findings merged across agents, worst first. */
  findings: (Finding & { agents: AgentId[] })[];
  /** Worth a look, but not scored: paths that are absent without proof, and breaks in files that load on demand. */
  elsewhere: Finding[];
  counts: {
    paths: Record<"ok" | "broken" | "suspect" | "unchecked", number>;
    commands: Record<"ok" | "broken" | "suspect" | "unchecked", number>;
  };
  /** Limits on this particular run, in plain words. */
  limits: string[];
};
