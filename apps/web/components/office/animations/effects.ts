import type { EventRow } from '../../shell/lib/event-stream';
import type { OfficeModel } from '../model';

/**
 * An office effect at agent `to`'s desk, played in lane `key`. A hand-off's `from` is null when a
 * workflow starts (the card comes from the CEO Office).
 */
export type OfficeEffect =
  | { kind: 'handoff'; key: string; from: string | null; to: string }
  | { kind: DeskEffect; key: string; to: string };
type DeskEffect = 'failed' | 'done' | 'merge' | 'arrive' | 'table';

const at = (kind: DeskEffect, agentId: string): OfficeEffect => ({
  kind,
  key: agentId,
  to: agentId,
});

/**
 * Maps an event to its office effect: a hand-off to an agent desk, or a merged pull request at the
 * desk of the run that merged it (`deskOfRun` finds it).
 */
export function effectFor(
  event: EventRow,
  deskOfRun: (runId: string) => string | undefined,
): OfficeEffect | null {
  if (event.type === 'artifact' && event.data?.kind === 'merge' && event.runId) {
    const desk = deskOfRun(event.runId);
    return desk ? at('merge', desk) : null;
  }
  if (event.type !== 'handoff' || !event.data?.toAgentId) return null;
  const to = String(event.data.toAgentId);
  const from = event.data.fromAgentId ? String(event.data.fromAgentId) : null;
  // One lane per sender keeps a figure from walking two routes at once.
  return { kind: 'handoff', key: from ?? to, from, to };
}

/**
 * Effects for what changed between two models: a new agent, a new failed run, a run that
 * completed, an agent that moves to or from the team table.
 */
export function changesBetween(prev: OfficeModel, next: OfficeModel): OfficeEffect[] {
  const before = new Map(prev.agents.map((a) => [a.id, a]));
  return next.agents.flatMap((agent) => {
    const was = before.get(agent.id);
    // The Unassigned desk comes and goes with its runs; it is not a new agent.
    if (!was) return agent.selectable ? [at('arrive', agent.id)] : [];
    const effects: OfficeEffect[] = [];
    if (agent.failedRunId && agent.failedRunId !== was.failedRunId)
      effects.push(at('failed', agent.id));
    else if (agent.state === 'done' && was.state !== 'done') effects.push(at('done', agent.id));
    if (String(agent.seat) !== String(was.seat)) effects.push(at('table', agent.id));
    return effects;
  });
}

// Events up to this much older than the scene still count as new (clock skew, slow chunk load).
const SLACK_MS = 2000;

/**
 * Returns a filter that passes each event once, oldest first, and only when it happened after
 * `since`: events already in the window on load or reconnect are history and do not replay.
 */
export function createEventGate(since: number) {
  const seen = new Set<string>();
  return (events: EventRow[]) => {
    const fresh = events.filter((e) => !seen.has(e.id) && Date.parse(e.at) >= since - SLACK_MS);
    for (const e of fresh) seen.add(e.id);
    return fresh.reverse();
  };
}
