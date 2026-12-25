import { describe, it, expect } from 'vitest';
import { officeModel, type OfficeInput } from '../apps/web/components/office/model';
import { resolveState } from '../apps/web/components/office/state';
import { deskSlots, stoolSpots, zonesFor } from '../apps/web/components/office/layout';
import { teamTable } from '../apps/web/components/office/team-table';

const NOW = Date.parse('2026-11-28T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const departments = [
  { id: '00000000-0000-4000-8000-0000000000a2', name: 'QA', sort: 20 },
  { id: '00000000-0000-4000-8000-0000000000a1', name: 'Engineering', sort: 10 },
];
const agent = (id: string, departmentId: string | null, createdAt = ago(1e6)) => ({
  id,
  name: id.toUpperCase(),
  role: 'Developer',
  departmentId,
  createdAt,
  archivedAt: null,
});
const run = (id: string, agentId: string | null, status: string, extra = {}) => ({
  id,
  agentId,
  status,
  prompt: 'Build the PDF export for the impact report',
  updatedAt: ago(5_000),
  ...extra,
});

function input(over: Partial<OfficeInput['snapshot']> = {}, rest: Partial<OfficeInput> = {}) {
  return {
    snapshot: {
      agents: [
        agent('devon', '00000000-0000-4000-8000-0000000000a1'),
        agent('quinn', '00000000-0000-4000-8000-0000000000a2'),
      ],
      departments,
      runs: [],
      approvals: [],
      sessions: [],
      settings: {},
      ...over,
    },
    events: [],
    now: NOW,
    showGuests: false,
    ...rest,
  } as OfficeInput;
}
const figure = (i: OfficeInput, id: string) => officeModel(i).agents.find((a) => a.id === id)!;

describe('a quiet run (#189)', () => {
  it('shows the silence instead of the prompt, and only while it runs', () => {
    const quiet = { quietSince: ago(25 * 60_000) };
    const note = (status: string) =>
      figure(input({ runs: [run('r1', 'devon', status, quiet)] }), 'devon').note;
    expect(note('running')).toBe('no activity for 25 min');
    expect(note('waiting_approval')).not.toContain('no activity');
  });
});

describe('state precedence', () => {
  it('orders paused > budget > approval > error > tool > working > done > idle', () => {
    const all = {
      paused: true,
      budget: true,
      waiting: true,
      error: true,
      tool: true,
      working: true,
      done: true,
    };
    const order = ['paused', 'budget', 'waiting', 'error', 'tool', 'working', 'done'] as const;
    let facts: Record<string, boolean> = { ...all };
    for (const state of order) {
      expect(resolveState(facts)).toBe(state);
      facts = { ...facts, [state]: false };
    }
    expect(resolveState(facts)).toBe('idle');
  });
});

describe('layout', () => {
  it('fills department slots by sort and adds the fixed zones', () => {
    const zones = zonesFor(departments);
    expect(zones.map((z) => z.name)).toEqual([
      'Engineering',
      'QA',
      'CEO Office',
      'Meeting',
      'Lounge',
    ]);
    expect(zones[0]).toMatchObject({ x: -10, z: 5 });
  });
  it('gives a front-row zone six desks', () => {
    expect(deskSlots(zonesFor(departments)[0])).toHaveLength(6);
  });
  it('packs desks tighter when a zone needs more, never closer than a desk', () => {
    const zone = zonesFor(departments)[0];
    expect(deskSlots(zone, 6)).toHaveLength(6);
    const tight = deskSlots(zone, 8);
    expect(tight.length).toBeGreaterThanOrEqual(8);
    const xs = [...new Set(tight.map(([x]) => x))].sort((a, b) => a - b);
    expect(xs[1] - xs[0]).toBeGreaterThanOrEqual(1.9);
    expect(deskSlots(zone, 500).length).toBeLessThan(500);
  });
});

describe('officeModel', () => {
  it('seats agents in their department zones by creation order, idle by default', () => {
    const i = input({
      agents: [
        agent('kai', '00000000-0000-4000-8000-0000000000a1', ago(1000)),
        agent('devon', '00000000-0000-4000-8000-0000000000a1', ago(5000)),
        agent('quinn', '00000000-0000-4000-8000-0000000000a2', ago(500)),
      ],
    });
    const model = officeModel(i);
    expect(model.agents.map((a) => [a.id, a.zoneId, a.state])).toEqual([
      ['devon', '00000000-0000-4000-8000-0000000000a1', 'idle'],
      ['kai', '00000000-0000-4000-8000-0000000000a1', 'idle'],
      ['quinn', '00000000-0000-4000-8000-0000000000a2', 'idle'],
    ]);
    expect(model.agents[0].desk).not.toEqual(model.agents[1].desk);
  });

  it('skips retired agents and seats agents without a department in the first zone', () => {
    const model = officeModel(
      input({
        agents: [
          { ...agent('old', '00000000-0000-4000-8000-0000000000a2'), archivedAt: ago(1) },
          agent('free', null),
        ],
      }),
    );
    expect(model.agents.map((a) => [a.id, a.zoneId])).toEqual([
      ['free', '00000000-0000-4000-8000-0000000000a1'],
    ]);
  });

  it('shows working with the prompt, then tool from the latest started tool event', () => {
    const runs = [run('r1', 'devon', 'running')];
    expect(figure(input({ runs }), 'devon')).toMatchObject({ state: 'working', bubble: null });
    expect(figure(input({ runs }), 'devon').note).toMatch(/^Build the PDF export/);
    const started = {
      id: 'e1',
      runId: 'r1',
      type: 'tool',
      at: ago(1000),
      data: { name: 'mcp__github__create_pull_request', phase: 'started' },
    };
    const withTool = input({ runs }, { events: [started] });
    expect(figure(withTool, 'devon')).toMatchObject({
      state: 'tool',
      note: 'github · create_pull_request',
    });
    expect(officeModel(withTool).mcpActive).toEqual(['github']);
    const completed = { ...started, id: 'e2', data: { id: 'x', phase: 'completed' } };
    expect(figure(input({ runs }, { events: [completed, started] }), 'devon').state).toBe(
      'working',
    );
  });

  it('forgets MCP servers seen more than 60 s ago', () => {
    const old = {
      id: 'e1',
      runId: 'r1',
      type: 'tool',
      at: ago(61_000),
      data: { name: 'mcp__linear__list', phase: 'started' },
    };
    expect(officeModel(input({}, { events: [old] })).mcpActive).toEqual([]);
  });

  it('raises the approval bubble for a pending permission and the budget bubble over it', () => {
    const runs = [run('r1', 'devon', 'waiting_approval')];
    const permission = { id: 'a1', runId: 'r1', request: { toolName: 'Bash' } };
    expect(figure(input({ runs, approvals: [permission] }), 'devon')).toMatchObject({
      state: 'waiting',
      bubble: 'approval',
      note: 'Bash',
    });
    const budget = {
      id: 'a2',
      runId: 'r1',
      request: { kind: 'budget', title: 'Budget limit reached' },
    };
    expect(figure(input({ runs, approvals: [permission, budget] }), 'devon')).toMatchObject({
      state: 'budget',
      bubble: 'budget',
    });
  });

  it('shows a budget-blocked queued run as budget', () => {
    const runs = [run('r1', 'devon', 'queued', { reason: 'budget' })];
    expect(figure(input({ runs }), 'devon').state).toBe('budget');
  });

  it('shows done and error for 60 s after the latest run ends, then idle', () => {
    expect(figure(input({ runs: [run('r1', 'devon', 'completed')] }), 'devon').state).toBe('done');
    expect(figure(input({ runs: [run('r1', 'devon', 'failed')] }), 'devon').state).toBe('error');
    const stale = run('r1', 'devon', 'completed', { updatedAt: ago(61_000) });
    expect(figure(input({ runs: [stale] }), 'devon').state).toBe('idle');
  });

  it('keeps the red ring while the latest run is failed, past the 60 s error window', () => {
    const old = run('r1', 'devon', 'failed', { updatedAt: ago(3_600_000) });
    const devon = figure(input({ runs: [old] }), 'devon');
    expect(devon).toMatchObject({ state: 'idle', failedRunId: 'r1', runIds: ['r1'] });
  });

  it('a newer run or a dismissal clears the red ring', () => {
    const old = run('r1', 'devon', 'failed');
    const newer = run('r2', 'devon', 'running');
    expect(figure(input({ runs: [newer, old] }), 'devon').failedRunId).toBeNull();
    const dismissed = new Set(['r1']);
    expect(figure(input({ runs: [old] }, { dismissed }), 'devon').failedRunId).toBeNull();
    // Dismissal is per run: the next failure shows again.
    const next = run('r3', 'devon', 'failed');
    expect(figure(input({ runs: [next, old] }, { dismissed }), 'devon').failedRunId).toBe('r3');
  });

  it('pauses every figure while Stop all holds, and restores states on resume', () => {
    const runs = [run('r1', 'devon', 'running')];
    const paused = { killSwitch: { all: true, agents: [], departments: [] } };
    expect(officeModel(input({ runs, settings: paused })).agents.map((a) => a.state)).toEqual([
      'paused',
      'paused',
    ]);
    const resumed = { killSwitch: { all: false, agents: [], departments: [] } };
    expect(figure(input({ runs, settings: resumed }), 'devon').state).toBe('working');
    const dept = {
      killSwitch: { all: false, agents: [], departments: ['00000000-0000-4000-8000-0000000000a2'] },
    };
    expect(officeModel(input({ runs, settings: dept })).agents.map((a) => a.state)).toEqual([
      'working',
      'paused',
    ]);
  });

  it('adds a subagent beside its parent only while the child session runs', () => {
    const runs = [run('r1', 'devon', 'running')];
    const child = {
      id: 'claude:t1',
      managed: true,
      parentId: 'claude:root',
      runId: 'r1',
      title: 'explorer',
      status: 'running',
    };
    const devon = figure(input({ runs, sessions: [child] }), 'devon');
    expect(devon.subagents).toEqual([
      { id: 'claude:t1', label: 'explorer', pos: [devon.desk[0] + 1.25, devon.desk[1] - 0.2] },
    ]);
    const ended = { ...child, status: 'completed' };
    expect(figure(input({ runs, sessions: [ended] }), 'devon').subagents).toEqual([]);
  });

  it('shows fresh external sessions as guests only while the toggle is on', () => {
    const session = {
      id: 'claude:x',
      managed: false,
      parentId: null,
      provider: 'claude',
      path: '/Users/me/agent-manager',
      title: 'Session',
      status: 'running',
      evidence: 'provider_event',
      lastSeen: ago(10_000),
    };
    const stale = { ...session, id: 'claude:y', lastSeen: ago(10 * 60_000) };
    const history = { ...session, id: 'claude:z', evidence: 'history' };
    const sessions = [session, stale, history];
    expect(officeModel(input({ sessions })).guests).toEqual([]);
    const guests = officeModel(input({ sessions }, { showGuests: true })).guests;
    expect(guests.map((g) => [g.id, g.label])).toEqual([
      ['claude:x', 'Claude Code · agent-manager'],
    ]);
  });

  it('gives guests the state of their external session (#281)', () => {
    const base = {
      id: 'claude:x',
      managed: false,
      parentId: null,
      provider: 'claude',
      path: '/p',
      title: 'Session',
      evidence: 'hook',
      lastSeen: ago(10_000),
    };
    const guest = (status: string, activity?: string) =>
      officeModel(
        input({ sessions: [{ ...base, status, data: { activity } }] }, { showGuests: true }),
      ).guests[0];
    expect(guest('running', 'Prompt submitted')).toMatchObject({ state: 'working', note: '' });
    expect(guest('running', 'Using Bash')).toMatchObject({ state: 'tool', note: 'Bash' });
    expect(guest('waiting_approval')).toMatchObject({ state: 'waiting' });
    expect(guest('idle', 'Response finished')).toMatchObject({ state: 'idle' });
  });

  it('seats the CEO in the CEO Office, even without departments (#282)', () => {
    const ceo = { ...agent('ceo', null), role: 'ceo' };
    const model = officeModel(input({ agents: [ceo, agent('devon', departments[1].id)] }));
    expect(model.agents.find((a) => a.id === 'ceo')).toMatchObject({ zoneId: 'ceo' });
    expect(officeModel(input({ agents: [ceo], departments: [] })).agents.map((a) => a.id)).toEqual([
      'ceo',
    ]);
  });

  it('puts active runs without an agent on an Unassigned desk in the first zone', () => {
    const model = officeModel(input({ runs: [run('r1', null, 'running')] }));
    expect(model.agents.at(-1)).toMatchObject({
      id: 'unassigned',
      zoneId: '00000000-0000-4000-8000-0000000000a1',
      state: 'working',
      selectable: false,
    });
    expect(
      officeModel(
        input({ runs: [run('r1', null, 'cancelled', { updatedAt: ago(1e6) })] }),
      ).agents.map((a) => a.id),
    ).not.toContain('unassigned');
  });

  it('packs a crowded zone, and lists agents past its tightest grid instead of dropping them', () => {
    const crowd = Array.from({ length: 40 }, (_, i) =>
      agent(`a${i}`, '00000000-0000-4000-8000-0000000000a1', ago(1e6 - i)),
    );
    const model = officeModel(input({ agents: crowd }));
    expect(model.agents.length).toBeGreaterThan(6);
    expect(model.agents.length + model.offFloor.length).toBe(40);
    expect(model.offFloor.every((a) => a.zoneId === '00000000-0000-4000-8000-0000000000a1')).toBe(
      true,
    );
    const desks = new Set(model.agents.map((a) => a.desk.join(',')));
    expect(desks.size).toBe(model.agents.length);
  });

  it('seats everyone in one Team zone when there are no departments', () => {
    const model = officeModel(input({ departments: [], runs: [run('r1', null, 'running')] }));
    expect(model.zones.filter((z) => z.kind === 'department').map((z) => z.name)).toEqual(['Team']);
    expect(model.agents.map((a) => [a.id, a.zoneId])).toEqual([
      ['devon', 'team'],
      ['quinn', 'team'],
      ['unassigned', 'team'],
    ]);
  });
});

describe('team table', () => {
  const ids = ['devon', 'quinn', 'sage', 'nova', 'iris', 'kai', 'rex'];
  const handoff = (instanceId: string, from: string | null, to: string, msAgo: number) => ({
    id: `${instanceId}-${from}-${to}-${msAgo}`,
    runId: null,
    type: 'handoff',
    data: { instanceId, fromAgentId: from, toAgentId: to },
    at: ago(msAgo),
  });
  // The shell's window is newest first.
  const newestFirst = (...events: ReturnType<typeof handoff>[]) =>
    events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const team = (...events: ReturnType<typeof handoff>[]) => teamTable(newestFirst(...events), NOW);

  it('needs 3 distinct agents of one instance', () => {
    expect(
      team(handoff('w1', null, 'devon', 300_000), handoff('w1', 'devon', 'quinn', 200_000)),
    ).toEqual([]);
    expect(
      team(
        handoff('w1', null, 'devon', 300_000),
        handoff('w1', 'devon', 'quinn', 200_000),
        handoff('w1', 'quinn', 'sage', 100_000),
      ),
    ).toEqual(['devon', 'quinn', 'sage']);
  });

  it('forgets hand-offs older than 10 minutes, so the team returns to its desks', () => {
    const events = [
      handoff('w1', 'devon', 'quinn', 9 * 60_000),
      handoff('w1', 'quinn', 'sage', 60_000),
    ];
    expect(team(...events)).toEqual(['devon', 'quinn', 'sage']);
    expect(teamTable(newestFirst(...events), NOW + 2 * 60_000)).toEqual([]);
  });

  it('does not mix instances, and picks the instance with the latest hand-off', () => {
    const split = [handoff('w1', 'devon', 'quinn', 60_000), handoff('w2', 'quinn', 'sage', 30_000)];
    expect(team(...split)).toEqual([]);
    expect(
      team(
        handoff('w1', 'devon', 'quinn', 90_000),
        handoff('w1', 'quinn', 'sage', 80_000),
        handoff('w2', 'nova', 'iris', 70_000),
        handoff('w2', 'iris', 'kai', 60_000),
      ),
    ).toEqual(['nova', 'iris', 'kai']);
  });

  it('seats at most 6, in the order they joined', () => {
    const chain = ids.slice(1).map((to, i) => handoff('w1', ids[i], to, 60_000 - i * 1000));
    expect(team(...chain)).toEqual(ids.slice(0, 6));
  });

  it('the model seats members on Meeting stools from event times alone (no replay on reload)', () => {
    const events = newestFirst(
      handoff('w1', null, 'devon', 300_000),
      handoff('w1', 'devon', 'quinn', 200_000),
      handoff('w1', 'quinn', 'sage', 100_000),
    );
    const agents = ['devon', 'quinn', 'sage'].map((id) =>
      agent(id, '00000000-0000-4000-8000-0000000000a1'),
    );
    const model = officeModel(input({ agents }, { events }));
    const meeting = model.zones.find((z) => z.kind === 'meeting')!;
    const stools = stoolSpots(meeting);
    expect(model.agents.map((a) => a.seat)).toEqual(stools.slice(0, 3));
    const later = officeModel(input({ agents }, { events, now: NOW + 10 * 60_000 }));
    expect(later.agents.map((a) => a.seat)).toEqual([null, null, null]);
  });
});
