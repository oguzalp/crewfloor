import { active, heldBy, quietFor, terminal } from '@crewfloor/shared';
import type { EventRow } from '../shell/lib/event-stream';
import { readKillSwitch } from '../shell/lib/kill-switch';
import type { Snapshot } from '../shell/lib/snapshot';
import { resolveState, type OfficeState } from './state';
import { guestsOf, type OfficeGuest } from './guests';
import { deskSlots, subagentOffsets, zonesFor, type Point, type Zone } from './layout';
import { teamSeats } from './team-table';
import { isQuiet } from '../runs/quiet';

type Row = Record<string, any>;
export type OfficeSubagent = { id: string; label: string; pos: Point };
export type OfficeAgent = {
  id: string;
  name: string;
  role: string;
  zoneId: string;
  /** Shirt colour: the zone's department colour. */
  color: string;
  desk: Point;
  state: OfficeState;
  /** Detail after the state in the pill, e.g. `github · create_pull_request`. */
  note: string;
  bubble: 'approval' | 'budget' | null;
  subagents: OfficeSubagent[];
  /** False for the Unassigned desk: it has no agent panel. */
  selectable: boolean;
  /** The latest run when it failed and was not dismissed: the desk keeps a red ring. */
  failedRunId: string | null;
  /** Runs at this desk, so a run's event finds its desk. */
  runIds: string[];
  /** The Meeting stool while this agent sits at the team table, else null (at its desk). */
  seat: Point | null;
};
export type { OfficeGuest };
export type OfficeModel = {
  zones: Zone[];
  agents: OfficeAgent[];
  /** Agents with no free desk in their zone even on the tightest grid: listed, not drawn. */
  offFloor: OfficeAgent[];
  guests: OfficeGuest[];
  mcpActive: string[];
};
export type OfficeInput = {
  snapshot: Pick<
    Snapshot,
    'agents' | 'departments' | 'runs' | 'approvals' | 'sessions' | 'settings'
  >;
  /** Recent events, newest first (the shell's event window). */
  events: EventRow[];
  now: number;
  showGuests: boolean;
  /** Failed runs whose red ring the user dismissed by opening the agent. */
  dismissed?: ReadonlySet<string>;
};

const RECENT_MS = 60_000;
const clip = (text: string, n = 32) => (text.length > n ? `${text.slice(0, n)}…` : text);
const age = (now: number, at: string) => now - new Date(at).getTime();

/** `mcp__github__create_pull_request` → `['github', 'create_pull_request']`; other tools have no server. */
const mcpParts = (name: string) => {
  const match = /^mcp__(.+?)__(.+)$/.exec(name);
  return match ? [match[1], match[2]] : null;
};

/** The one place that maps runs, approvals, sessions and events to figure states. */
function figureState(runs: Row[], input: OfficeInput, paused: boolean) {
  const { snapshot, events, now } = input;
  const ids = new Set(runs.map((r) => r.id));
  const pending = snapshot.approvals.filter((a) => ids.has(a.runId));
  const budget = pending.find((a) => a.request?.kind === 'budget');
  const permission = pending.find((a) => a.request?.kind !== 'budget');
  const current = runs.find((r) => !terminal(r.status));
  const latest = runs[0];
  const recent = latest && terminal(latest.status) && age(now, latest.updatedAt) < RECENT_MS;
  const tool = current && events.find((e) => e.runId === current.id && e.type === 'tool' && e.data);
  const toolName = tool?.data.phase === 'started' ? String(tool.data.name ?? 'tool') : '';
  const state = resolveState({
    paused,
    budget: !!budget || current?.reason === 'budget',
    waiting: !!permission || current?.status === 'waiting_approval',
    error: recent && latest.status === 'failed',
    tool: !!toolName && !!current && active(current.status),
    working: !!current && active(current.status),
    done: recent && latest.status === 'completed',
  });
  const request = permission?.request ?? {};
  const notes: Partial<Record<OfficeState, string>> = {
    budget: 'limit reached',
    waiting: clip(String(request.title || request.toolName || request.method || '')),
    error: 'run failed',
    tool: (mcpParts(toolName) ?? [toolName]).join(' · '),
    working: clip(String(current?.prompt ?? '')),
  };
  // #189: the silence says more than the tool or the prompt it started with.
  if (current && isQuiet(current))
    notes.tool = notes.working = `no activity for ${quietFor(current.quietSince, now)}`;
  const bubble = state === 'budget' ? 'budget' : state === 'waiting' ? 'approval' : null;
  // Unlike the error pill, the ring has no time limit: only a newer run or a dismissal clears it.
  const failedRunId =
    latest?.status === 'failed' && !input.dismissed?.has(latest.id) ? String(latest.id) : null;
  return { state, note: notes[state] ?? '', bubble, failedRunId, current } as const;
}

function subagentsOf(run: Row | undefined, sessions: Row[], desk: Point): OfficeSubagent[] {
  if (!run) return [];
  return sessions
    .filter((s) => s.managed && s.parentId && s.runId === run.id && active(s.status))
    .slice(0, subagentOffsets.length)
    .map((s, i) => ({
      id: s.id,
      label: String(s.title),
      pos: [desk[0] + subagentOffsets[i][0], desk[1] + subagentOffsets[i][1]],
    }));
}

function mcpActiveIn({ events, now }: OfficeInput): string[] {
  const servers = events
    .filter((e) => e.type === 'tool' && age(now, e.at) < RECENT_MS)
    .map((e) => mcpParts(String(e.data?.name ?? ''))?.[0])
    .filter((s): s is string => !!s);
  return [...new Set(servers)];
}

/** Zones, desks and figure states for the office scene; pure, so it is tested without WebGL. */
export function officeModel(input: OfficeInput): OfficeModel {
  const { snapshot } = input;
  const zones = zonesFor(snapshot.departments);
  const departmentZones = zones.filter((z) => z.kind === 'department');
  const ceoZone = zones.find((z) => z.kind === 'ceo');
  // The CEO sits in the CEO Office (#282); everyone else in their department, else the first one.
  const home = (agent: Row) =>
    agent.role === 'ceo'
      ? ceoZone
      : (departmentZones.find((z) => z.id === agent.departmentId) ?? departmentZones[0]);
  const killSwitch = readKillSwitch(snapshot.settings);
  const seated = new Map<string, number>();
  const agents: OfficeAgent[] = [];
  const seats = teamSeats(input.events, input.now, zones);

  const working = [...snapshot.agents]
    .filter((a) => !a.archivedAt)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const unassigned = snapshot.runs.filter((r) => !r.agentId);
  const showUnassigned = figureState(unassigned, input, false).state !== 'idle';
  // How many desks each zone needs, so a crowded zone packs its desks tighter.
  const needed = new Map<string, number>();
  const want = (zone: Zone | undefined) =>
    zone && needed.set(zone.id, (needed.get(zone.id) ?? 0) + 1);
  working.forEach((agent) => want(home(agent)));
  if (showUnassigned) want(departmentZones[0]);
  const desks = new Map(zones.map((z) => [z.id, deskSlots(z, needed.get(z.id) ?? 0)]));
  const offFloor: OfficeAgent[] = [];

  const seat = (zone: Zone | undefined, runs: Row[], agent: Row | null) => {
    if (!zone) return;
    const index = seated.get(zone.id) ?? 0;
    const desk = desks.get(zone.id)?.[index];
    seated.set(zone.id, index + 1);
    const paused = !!heldBy(killSwitch, {
      agentId: agent?.id,
      departmentId: agent?.departmentId,
    });
    const { current, ...shown } = figureState(runs, input, paused);
    (desk ? agents : offFloor).push({
      id: agent?.id ?? 'unassigned',
      name: agent?.name ?? 'Unassigned',
      role: agent?.role ?? 'Runs without an agent',
      zoneId: zone.id,
      color: zone.color,
      desk: desk ?? [zone.x, zone.z],
      subagents: desk ? subagentsOf(current, snapshot.sessions, desk) : [],
      selectable: !!agent,
      runIds: runs.map((r) => String(r.id)),
      seat: seats.get(agent?.id ?? '') ?? null,
      ...shown,
    });
  };

  working.forEach((agent) =>
    seat(
      home(agent),
      snapshot.runs.filter((r) => r.agentId === agent.id),
      agent,
    ),
  );
  if (showUnassigned) seat(departmentZones[0], unassigned, null);

  return {
    zones,
    agents,
    offFloor,
    guests: guestsOf(snapshot.sessions, input.now, input.showGuests),
    mcpActive: mcpActiveIn(input),
  };
}
