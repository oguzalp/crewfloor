import type { EventRow } from '../shell/lib/event-stream';
import { stoolSpots, type Point, type Zone } from './layout';

// Workflow steps run one after another, so a team's hand-offs are minutes apart.
const TEAM_WINDOW_MS = 10 * 60_000;
const TEAM_SIZE = 3;
const STOOLS = 6;

/**
 * Agents who sit at the Meeting table, in stool order: the workflow instance where 3 or more
 * distinct agents took part in hand-offs within the last 10 minutes. Derived from event times
 * only, so a reload or reconnect shows the same table.
 *
 * shortcut: one table; the instance with the latest hand-off wins and only its first 6 agents
 * (by arrival) sit, others stay at their desks. Upgrade if parallel teams become common.
 */
export function teamTable(events: EventRow[], now: number): string[] {
  const teams = new Map<string, { agents: Set<string>; last: number }>();
  // Oldest first, so stools fill in the order agents joined.
  for (const event of [...events].reverse()) {
    const at = Date.parse(event.at);
    const instance = event.data?.instanceId;
    if (event.type !== 'handoff' || !instance || now - at > TEAM_WINDOW_MS) continue;
    const team = teams.get(instance) ?? { agents: new Set<string>(), last: 0 };
    for (const agent of [event.data.fromAgentId, event.data.toAgentId])
      if (agent) team.agents.add(String(agent));
    team.last = Math.max(team.last, at);
    teams.set(instance, team);
  }
  const latest = [...teams.values()]
    .filter((team) => team.agents.size >= TEAM_SIZE)
    .sort((a, b) => b.last - a.last)[0];
  return latest ? [...latest.agents].slice(0, STOOLS) : [];
}

/** Each team member's Meeting stool, by agent id. */
export function teamSeats(events: EventRow[], now: number, zones: Zone[]): Map<string, Point> {
  const stools = stoolSpots(zones.find((z) => z.kind === 'meeting')!);
  return new Map(teamTable(events, now).map((id, i) => [id, stools[i]]));
}
