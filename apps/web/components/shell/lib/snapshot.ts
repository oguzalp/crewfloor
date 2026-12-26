import type { HostPluginRow } from '../../skills/plugin-format';
import type { AgentNote } from '@crewfloor/shared';
type Row = Record<string, any>;
export type Snapshot = {
  projects: Row[];
  /** Archived projects: names for history and the Settings list only, never a picker. */
  archivedProjects: Row[];
  tasks: Row[];
  runs: Row[];
  sessions: Row[];
  skills: Row[];
  schedules: Row[];
  approvals: Row[];
  settings: Record<string, any>;
  agents: Row[];
  departments: Row[];
  connections: Row[];
  mcpServers: Row[];
  agentTemplates: Row[];
  goals: Row[];
  hostPlugins: HostPluginRow[];
  /** #100: plan usage per sign-in (Claude's 5-hour window), as the provider last reported it. */
  providerLimits?: Row[];
  /** #191: notes agents suggest, waiting for a person. */
  noteSuggestions?: AgentNote[];
};
export const emptySnapshot: Snapshot = {
  projects: [],
  archivedProjects: [],
  tasks: [],
  runs: [],
  sessions: [],
  skills: [],
  schedules: [],
  approvals: [],
  settings: {},
  agents: [],
  departments: [],
  connections: [],
  mcpServers: [],
  agentTemplates: [],
  goals: [],
  hostPlugins: [],
  providerLimits: [],
  noteSuggestions: [],
};

/** A project by id, archived ones included, for names on history (runs, chats, workflows). */
export const findProject = (snapshot: Snapshot, id: string | null | undefined) =>
  snapshot.projects.find((p) => p.id === id) ?? snapshot.archivedProjects?.find((p) => p.id === id);
