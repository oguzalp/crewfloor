import { terminal } from '@crewfloor/shared';
import type { OfficeState } from '../office/state';

/** One message of a conversation as `GET /conversations/:id` returns it. */
export type Turn = {
  runId: string;
  prompt: string;
  model: string | null;
  effort: string | null;
  /** What the session reported sending; 'none' = no level sent, null = not reported yet. */
  appliedEffort: string | null;
  status: string;
  reason: string | null;
  error: string | null;
  reply: string | null;
  worktree: string | null;
  createdAt: string;
  updatedAt: string;
  costUsd: number | null;
  tools: string[];
};
export type Conversation = {
  id: string;
  agentId: string;
  projectId: string;
  title: string;
  archivedAt: string | null;
};
export type Event = { type: string; data: Record<string, any> };

/** Think levels a chat offers; '' = the agent's own level. */
export const thinkLevels = ['', 'low', 'medium', 'high'] as const;
export type Think = (typeof thinkLevels)[number];

const title = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** The footer's Think text: what the provider got, and how it differs from what was asked. */
export function thinkLabel(effort: string | null, applied: string | null) {
  if (applied === 'none') return effort ? 'Think not supported' : 'Think default';
  if (!applied) return effort ? `Think ${title(effort)}` : 'Think default';
  if (effort && applied !== effort)
    return `Think ${title(effort)} → ${title(applied)} (model maximum)`;
  return `Think ${title(applied)}`;
}

/** A run status as an agent state, for the list's status dot (DESIGN#agent-states). */
export function runState(status: string | null, reason?: string | null): OfficeState {
  if (!status) return 'idle';
  if (status === 'waiting_approval') return 'waiting';
  if (reason === 'budget' && (status === 'queued' || status === 'cancelled')) return 'budget';
  if (status === 'completed') return 'done';
  if (status === 'failed' || status === 'interrupted') return 'error';
  return terminal(status) || status === 'queued' ? 'idle' : 'working';
}

/** Queued runs created before this one: the runs ahead of it for the two global slots. */
export const runsAhead = (runs: Record<string, any>[], createdAt: string) =>
  runs.filter((r) => r.status === 'queued' && r.createdAt < createdAt).length;

const rootMessage = (e: Event) => e.type === 'message' && !e.data.parentToolUseId && !e.data.kind;

/** The root agent's text so far, from a live run's events. */
export const liveText = (events: Event[]) =>
  events
    .filter(rootMessage)
    .map((e) => e.data.text ?? '')
    .join('');

/** The tool a live run is in now: the last started tool, unless a result followed it. */
export function currentTool(events: Event[]) {
  const last = events.filter((e) => e.type === 'tool').at(-1);
  if (!last || last.data.phase !== 'started') return null;
  return String(last.data.name || last.data.title || last.data.type || 'tool');
}

/** Duration of a finished run, from its creation to its terminal update. */
export function duration(turn: Pick<Turn, 'createdAt' | 'updatedAt' | 'status'>) {
  if (!terminal(turn.status)) return null;
  const s = Math.round((Date.parse(turn.updatedAt) - Date.parse(turn.createdAt)) / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** Send is blocked while the latest run is active or interrupted (never replayed). */
export function sendBlock(latest: Turn | undefined) {
  if (!latest) return null;
  if (!terminal(latest.status)) return 'active' as const;
  return latest.status === 'interrupted' ? ('interrupted' as const) : null;
}
