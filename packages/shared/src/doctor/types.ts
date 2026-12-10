import type { Runtime, ToolSearchMode } from '../agents';

/**
 * What the doctor knows about one active agent, as its next run would load it (#145).
 * Instructions arrive as a length only, so no finding can carry their text.
 */
export interface DoctorAgent {
  id: string;
  name: string;
  runtime: Runtime;
  model: string;
  effort: string | null;
  instructionsChars: number;
  runCapUsd: number | null;
  budgetMonthlyUsd: number | null;
  /** The run's MCP tool search mode; null when the runtime has none or no server is granted. */
  toolSearch: ToolSearchMode | null;
  /** Effective, configured MCP grants. `tools: null` = all; `serverTools: null` = list unknown. */
  mcp: {
    server: string;
    tools: string[] | null;
    serverTools: number | null;
    /** Granted on the agent only, so an agent update can remove it. */
    own: boolean;
  }[];
  /** `assigned`: on the agent itself and not a global skill. */
  skills: { slug: string; description: string; assigned: boolean }[];
  subagents: { slug: string; model: string | null; tools: string[] | null }[];
  /** Last completed runs on the current runtime, newest first. */
  runs: DoctorRun[];
}

/** What one completed run recorded; null = not reported, never estimated. */
export interface DoctorRun {
  model: string;
  configHash: string | null;
  mcpServers: string[];
  skills: string[];
  /** Null when event retention may already have removed the run's tool events. */
  tools: { calls: number; mcpServers: string[]; skills: string[] } | null;
  baselineContextTokens: number | null;
  /** Input including cache writes and reads. */
  inputTokens: number | null;
  cacheReadTokens: number | null;
  outputTokens: number | null;
}

/** A heavy plugin granted to a department, with the Claude agents there that load it. */
export interface DoctorDepartmentPlugin {
  plugin: string;
  department: string;
  agents: number;
}

/** A project's CLAUDE.md with its imports, as the runner last measured it. */
export interface DoctorProjectFile {
  project: string;
  lines: number;
  characters: number;
}

export interface DoctorSnapshot {
  agents: DoctorAgent[];
  departmentPlugins: DoctorDepartmentPlugin[];
  projectFiles: DoctorProjectFile[];
}

export type DoctorFix =
  // A partial agent update; it must pass parseAgentUpdate like an editor save.
  | { kind: 'patch'; patch: { effort?: string; model?: string } }
  // One subagent's model; a full `subagents` patch would carry every subagent's instructions.
  | { kind: 'subagent-model'; slug: string; model: string }
  | { kind: 'remove-mcp-grant'; server: string }
  | { kind: 'unassign-skill'; slug: string }
  | { kind: 'manual'; steps: string[] };

export interface DoctorFinding {
  ruleId: string;
  severity: 'warn' | 'info';
  agentId?: string;
  agentName?: string;
  /** Set on findings about a project, which have no agent. */
  projectName?: string;
  title: string;
  /** The numbers (and for skills the description) behind the finding. */
  evidence: Record<string, number | string>;
  fix: DoctorFix;
}

/** An agent the doctor could not resolve, with the reason its launch would fail. */
export interface DoctorSkipped {
  agentId: string;
  agentName: string;
  reason: string;
}

export interface DoctorReport {
  findings: DoctorFinding[];
  skipped: DoctorSkipped[];
}
