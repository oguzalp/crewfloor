import { describe, it, expect } from 'vitest';
import {
  officeModel,
  type OfficeAgent,
  type OfficeInput,
} from '../apps/web/components/office/model';
import {
  announcements,
  listSections,
  statusText,
  type Announced,
} from '../apps/web/components/office/list-model';

const NOW = Date.parse('2026-11-28T12:00:00Z');
const eng = '00000000-0000-4000-8000-0000000000a1';
const qa = '00000000-0000-4000-8000-0000000000a2';
const agent = (id: string, departmentId: string | null) => ({
  id,
  name: id.toUpperCase(),
  role: 'Developer',
  departmentId,
  createdAt: new Date(NOW - 1e6).toISOString(),
  archivedAt: null,
});
const fixture = {
  snapshot: {
    agents: [agent('devon', eng), agent('quinn', qa), agent('nora', null)],
    departments: [
      { id: eng, name: 'Engineering', sort: 10 },
      { id: qa, name: 'QA', sort: 20 },
      { id: '00000000-0000-4000-8000-0000000000a3', name: 'Design', sort: 30 },
    ],
    runs: [
      { id: 'r1', agentId: 'devon', status: 'waiting_approval', prompt: 'x', updatedAt: '' },
      { id: 'r2', agentId: null, status: 'running', prompt: 'Fix the build', updatedAt: '' },
    ],
    approvals: [{ id: 'a1', runId: 'r1', request: { toolName: 'Bash' } }],
    sessions: [],
    settings: {},
  },
  events: [],
  now: NOW,
  showGuests: false,
} as unknown as OfficeInput;

describe('list view', () => {
  it('shows exactly the agents and states the 3D scene gets from the same model', () => {
    const model = officeModel(fixture);
    const sections = listSections(model);
    const listed = sections.flatMap((s) => s.agents);
    // Same objects, so the same names, states, notes and bubbles as the 3D figures.
    expect(listed).toHaveLength(model.agents.length);
    expect(new Set(listed)).toEqual(new Set(model.agents));
    expect(sections.map((s) => [s.zone.name, s.agents.map((a) => a.id)])).toEqual([
      ['Engineering', ['devon', 'nora', 'unassigned']],
      ['QA', ['quinn']],
      ['Design', []],
    ]);
    const devon = listed.find((a) => a.id === 'devon')!;
    expect([statusText(devon), devon.bubble]).toEqual(['Awaiting approval · Bash', 'approval']);
  });

  it('lists the CEO Office first when the CEO sits there (#282)', () => {
    const ceo = { ...agent('ceo', null), role: 'ceo' };
    const snapshot = { ...fixture.snapshot, agents: [ceo, ...fixture.snapshot.agents] };
    const sections = listSections(officeModel({ ...fixture, snapshot }));
    expect(sections.map((s) => [s.zone.name, s.agents.length])[0]).toEqual(['CEO Office', 1]);
  });
});

describe('announcements', () => {
  const figure = (state: OfficeAgent['state'], note = '') =>
    ({ id: 'devon', name: 'Devon', state, note }) as OfficeAgent;

  it('records agents silently at first, then reads out a change', () => {
    const seen: Announced = new Map();
    expect(announcements(seen, [figure('idle')], 0)).toEqual([]);
    expect(announcements(seen, [figure('idle')], 1000)).toEqual([]);
    expect(announcements(seen, [figure('working', 'Build')], 2000)).toEqual([
      'Devon: Working · Build',
    ]);
  });

  it('reads at most one change per agent every 5 s and catches up on the latest state', () => {
    const seen: Announced = new Map();
    announcements(seen, [figure('idle')], 0);
    expect(announcements(seen, [figure('working')], 1000)).toEqual(['Devon: Working']);
    expect(announcements(seen, [figure('waiting', 'Bash')], 3000)).toEqual([]);
    expect(announcements(seen, [figure('done')], 5999)).toEqual([]);
    expect(announcements(seen, [figure('done')], 6000)).toEqual(['Devon: Done']);
  });
});
