import { label } from '../shell/lib/format';

type Row = Record<string, any>;
type Variant = 'paused' | 'waiting' | 'working' | 'idle';

/** The agent's state tag: Paused while a switch holds it, else its active run's status, else Idle. */
export function agentState(
  active: Row | undefined,
  paused: boolean,
): { text: string; variant: Variant } {
  if (paused) return { text: 'Paused', variant: 'paused' };
  if (!active) return { text: 'Idle', variant: 'idle' };
  const waiting = active.status === 'waiting_approval';
  return { text: label(active.status), variant: waiting ? 'waiting' : 'working' };
}

/** Runs created at or after `from`; `runs` are the agent's runs in `/state`. */
export const runsSince = (runs: Row[], from: Date) =>
  runs.filter((r) => new Date(r.createdAt) >= from).length;

/** Bar colour by the agent's own threshold, named like the server's budget states. */
export function budgetState(spentUsd: number, limitUsd: number, warnPct: number) {
  if (spentUsd >= limitUsd) return 'blocked' as const;
  return spentUsd >= (limitUsd * warnPct) / 100 ? ('warn' as const) : ('ok' as const);
}

/** Active goals behind the tasks of the agent's runs, as "title done/all". */
export function worksOn(runs: Row[], tasks: Row[], goals: Row[]) {
  const goalIds = new Set(runs.map((r) => tasks.find((t) => t.id === r.taskId)?.goalId));
  return goals
    .filter((g) => g.status === 'active' && goalIds.has(g.id))
    .map((g) => `${g.title} ${g.doneCount}/${g.taskCount}`)
    .join(', ');
}
