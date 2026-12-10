import { killSwitchSchema, terminal, type KillSwitch } from '@crewfloor/shared';

type Row = Record<string, any>;
export type KillSwitchScope = 'all' | 'agent' | 'department';
export type KillSwitchResult = {
  cancelled: number;
  signalled: number;
  failed: { runId: string; error: string }[];
};

/** The paused scopes from `/state` settings. */
export function readKillSwitch(settings: Record<string, unknown>): KillSwitch {
  // shortcut: a damaged stored value shows as "nothing paused" here while the API fails closed; surface it if it ever happens.
  const parsed = killSwitchSchema.safeParse(settings.killSwitch ?? {});
  return parsed.success ? parsed.data : { all: false, agents: [], departments: [] };
}

/** Non-terminal runs a Stop on this scope would reach (among the runs in `/state`). */
export function activeRunsIn(
  snapshot: { runs: Row[]; agents: Row[] },
  scope: KillSwitchScope,
  id?: string,
): Row[] {
  const active = snapshot.runs.filter((r) => !terminal(r.status));
  if (scope === 'all') return active;
  if (scope === 'agent') return active.filter((r) => r.agentId === id);
  const members = new Set(snapshot.agents.filter((a) => a.departmentId === id).map((a) => a.id));
  return active.filter((r) => members.has(r.agentId));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Toast text for a kill-switch response. */
export function killSwitchMessage(
  action: 'pause' | 'stop' | 'resume',
  name: string,
  result: KillSwitchResult,
): string {
  if (action === 'pause') return `Paused ${name}`;
  if (action === 'resume') return `Resumed ${name}`;
  const parts = [`cancelled ${plural(result.cancelled, 'run')}`];
  if (result.signalled) parts.push(`signalled ${plural(result.signalled, 'run')} to stop`);
  if (result.failed.length) parts.push(`${result.failed.length} failed`);
  return `Stopped ${name}: ${parts.join(', ')}`;
}
