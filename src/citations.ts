import type { SourceId } from "./types.ts";

export type Citation = { title: string; url: string; says: string };

/** Every rule in the rubric points at one of these. Last read on 2026-12-24. */
export const CITATIONS: Record<SourceId, Citation> = {
  "claude-memory": {
    title: "Claude Code: how Claude remembers your project",
    url: "https://code.claude.com/docs/en/memory",
    says: "Reads AGENTS.md only when there is no CLAUDE.md. Aim for under 200 lines. Imports go four hops deep and are ignored inside code spans.",
  },
  "claude-settings": {
    title: "Claude Code: settings",
    url: "https://code.claude.com/docs/en/settings",
    says: "Permission rules and hooks are enforced by the client. Instruction files are context the model may not follow.",
  },
  "codex-agents-md": {
    title: "Codex: custom instructions with AGENTS.md",
    url: "https://developers.openai.com/codex/guides/agents-md",
    says: "One file per directory, AGENTS.override.md first. Stops at project_doc_max_bytes, 32 KiB by default.",
  },
  "antigravity-rules": {
    title: "Antigravity: rules",
    url: "https://antigravity.google/docs/rules",
    says: "Loads AGENTS.md and GEMINI.md together. Cuts a file at 24,000 bytes. Drops a .agents/rules file that has no valid trigger in its frontmatter.",
  },
  "openai-harness": {
    title: "OpenAI: harness engineering",
    url: "https://openai.com/index/harness-engineering/",
    says: "Keep AGENTS.md to about 100 lines as a map. Use linters and CI to check that the docs are current and cross-linked.",
  },
  "eth-agents-md": {
    title: "Gloaguen et al. 2026: Evaluating AGENTS.md",
    url: "https://arxiv.org/abs/2602.11988",
    says: "Agents follow context files, but the files add steps and cost, and overviews do not help. Keep only minimal requirements such as repo-specific tooling.",
  },
};
