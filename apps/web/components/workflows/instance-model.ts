import { itemStatusOf } from '@crewfloor/shared';
import { label } from '../shell/lib/format';

type Row = Record<string, any>;
export type InstanceRow = {
  id: string;
  taskId: string;
  currentStepId: string | null;
  currentRunId: string | null;
  status: string;
  reason: string | null;
  error?: string | null;
  loops: Record<string, number>;
  /** In order; the diagram (#129) draws the path from them. */
  handoffs?: { toStepId: string | null; reason: string }[];
  /** #139: the branch runs of the current parallel step, in order. */
  branches?: { branch: string; runId: string; status: string; outcome: string | null }[];
};
/** One task that finished a workflow (`GET /workflows/:id/finished`), with its earlier tries. */
export type FinishedTask = {
  /** The task's newest instance. */
  id: string;
  taskId: string;
  title: string;
  externalUrl: string | null;
  status: string;
  loops: Record<string, number>;
  runId: string | null;
  finishedAt: string;
  earlier: { id: string; status: string; finishedAt: string }[];
};
export const OPEN = ['running', 'waiting', 'escalated'];
export const loopsUsed = (loops: Record<string, number>) =>
  Object.values(loops).reduce((a, b) => a + b, 0);

export type OpenState = {
  /** `ask`: an approval waits for you; `stopped`: it goes on only when you act. */
  kind: 'ask' | 'stopped' | 'running' | 'waiting';
  text: string;
};

const waits: Record<string, string> = {
  task_busy: 'Waiting for another run on this task',
  no_agent: 'Waiting for an agent',
  dependencies: 'Waiting for other tasks',
  // #66: a merge gate retrying while the pull request's checks run.
  checks: 'Waiting for checks',
  provider_limit: 'Waiting for the usage limit to reset',
};
const stops: Record<string, string> = {
  loop_limit: 'Loop limit reached',
  max_depth: 'Hand-off limit reached',
  agent_declined: 'Handed back to you',
  agent_blocked: 'Blocked',
  tests_gate: 'Tests do not meet the gate',
  deliverables: 'Waiting for you to approve its files',
  step_failed: 'Step failed',
  budget: 'Stopped by its budget',
  interrupted: 'Interrupted',
};

/** What an open instance does now, in a few words, and whether it needs you. */
export function openState(i: InstanceRow, live: { approvals: Row[]; runs: Row[]; agents: Row[] }) {
  const runIds = [i.currentRunId, ...(i.branches ?? []).map((b) => b.runId)];
  const ask = live.approvals.find((a) => runIds.includes(a.runId));
  const run = live.runs.find((r) => r.id === (ask?.runId ?? i.currentRunId));
  const agent = live.agents.find((a) => a.id === run?.agentId)?.name;
  const { status, reason } = itemStatusOf(i);
  const state = (kind: OpenState['kind'], text: string): OpenState => ({ kind, text });
  if (status === 'waiting') return state('waiting', waits[reason ?? ''] ?? 'Waiting');
  if (status === 'escalated')
    return state(
      ask ? 'ask' : 'stopped',
      stops[reason ?? ''] ?? (reason ? label(reason) : 'Needs you'),
    );
  if (ask) return state('ask', `${agent ?? 'This step'} needs your answer`);
  if ((i.branches?.length ?? 0) > 1) return state('running', `${i.branches!.length} branches`);
  if (run?.status === 'queued') return state('waiting', `Waiting for ${agent ?? 'a free slot'}`);
  return state('running', agent ? `${agent} is working` : 'Running');
}

const rank = { ask: 0, stopped: 1, running: 2, waiting: 3 };
/** Those that need you first, then what runs, then what waits; the order they came in otherwise. */
export const sortOpen = <T extends { state: OpenState }>(rows: T[]) =>
  [...rows].sort((a, b) => rank[a.state.kind] - rank[b.state.kind]);
export const needsYou = (state: OpenState) => rank[state.kind] < 2;

export const finishedLabel = (status: string) => (status === 'done' ? 'Done' : 'Cancelled');

/** `/workflows/<id>`, on its diagram, its open tasks or its finished ones. */
export type WorkflowView = 'diagram' | 'open' | 'finished';
export const workflowHref = (id: string, view: WorkflowView = 'diagram') =>
  `/workflows/${id}${view === 'diagram' ? '' : `?view=${view}`}`;
