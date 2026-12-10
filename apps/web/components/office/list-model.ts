import type { OfficeAgent, OfficeGuest, OfficeModel } from './model';
import { stateStyle } from './state';

/** The pill text both views show, e.g. `Awaiting approval · Bash`. */
export const statusText = (agent: OfficeAgent) => {
  const { label } = stateStyle[agent.state];
  return agent.note ? `${label} · ${agent.note}` : label;
};

/** A guest's pill text, e.g. `Tool · Bash`. */
export const guestText = (guest: Pick<OfficeGuest, 'state' | 'note'>) => {
  const { label } = stateStyle[guest.state];
  return guest.note ? `${label} · ${guest.note}` : label;
};

/**
 * List mode: the CEO Office when someone sits there, then one section per department zone, with
 * the agents the 3D scene seats there (and any it has no desk for).
 */
export const listSections = (model: OfficeModel) =>
  model.zones
    .map((zone) => ({
      zone,
      // Agents without a free desk in the 3D scene are still listed here.
      agents: [...model.agents, ...(model.offFloor ?? [])].filter((a) => a.zoneId === zone.id),
    }))
    .filter(
      ({ zone, agents }) => zone.kind === 'department' || (zone.kind === 'ceo' && agents.length),
    )
    .sort((a, b) => Number(b.zone.kind === 'ceo') - Number(a.zone.kind === 'ceo'));

export const ANNOUNCE_GAP_MS = 5000;
export type Announced = Map<string, { text: string; at: number }>;

/**
 * Status changes to read out, at most one per agent every 5 s. A change held back by the limit
 * is read on a later call, so the last state always gets announced. Updates `seen` in place;
 * agents seen for the first time are recorded silently.
 */
export function announcements(seen: Announced, agents: OfficeAgent[], now: number): string[] {
  const messages: string[] = [];
  for (const agent of agents) {
    const text = `${agent.name}: ${statusText(agent)}`;
    const last = seen.get(agent.id);
    if (!last) seen.set(agent.id, { text, at: -Infinity });
    else if (last.text !== text && now - last.at >= ANNOUNCE_GAP_MS) {
      seen.set(agent.id, { text, at: now });
      messages.push(text);
    }
  }
  return messages;
}
