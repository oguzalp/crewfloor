import { describe, it, expect } from 'vitest';
import {
  assignee,
  canConfirm,
  chosenTarget,
  existingLabel,
  ceoStatus,
  createLabel,
  editTask,
  groupByDay,
  parallelLimit,
  removeTask,
  startedTitles,
  type CeoPlan,
} from '../apps/web/components/shell/lib/ceo';

const plan = (over: Partial<CeoPlan>): CeoPlan => ({
  id: 'p',
  runId: null,
  source: 'ceo',
  projectId: 'proj',
  message: 'm',
  summary: '',
  tasks: [],
  goal: null,
  batchId: null,
  status: 'proposed',
  auto: false,
  reason: null,
  created: null,
  createdAt: new Date(2026, 11, 1, 12).toISOString(),
  ...over,
});
const tasks = [
  { title: 'A', brief: 'a', agentOrRole: 'dev' },
  { title: 'B', brief: 'b', agentOrRole: 'qa' },
];

const team = [
  { id: 'a1', name: 'Ada', role: 'Dev', archivedAt: null },
  { id: 'a2', name: 'Quin', role: 'QA', archivedAt: null },
  { id: 'a3', name: 'Old', role: 'Analyst', archivedAt: '2026-12-01' },
  { id: 'c', name: 'Boss', role: 'ceo', archivedAt: null },
];

describe('the agent picker of a plan', () => {
  const at = (agentOrRole: string) => ({ title: 'T', brief: '', agentOrRole });
  it('keeps a role whatever its case, an agent id and a hire', () => {
    expect(chosenTarget(at('dev'), team)).toBe('dev');
    expect(chosenTarget(at('a2'), team)).toBe('a2');
    expect(chosenTarget(at('hire-1'), team, [{ key: 'hire-1', name: 'New' }])).toBe('hire-1');
  });
  it('asks for an agent when nobody fits, and keeps Create off', () => {
    for (const target of ['analyst', 'a3', 'c', 'ceo']) {
      expect(chosenTarget(at(target), team)).toBe('');
      expect(canConfirm([at(target)], team)).toBe(false);
    }
  });
});

describe('parallelLimit (#156)', () => {
  it('takes 1 to 10 and refuses the rest', () => {
    expect(['1', '10'].map(parallelLimit)).toEqual([1, 10]);
    expect(['', '0', '11', '2.5', '-1'].map(parallelLimit)).toEqual([null, null, null, null, null]);
  });
});

describe('groupByDay', () => {
  it('groups newest-first plans by local day, keeping order', () => {
    const days = groupByDay([
      plan({ id: '3', createdAt: new Date(2026, 11, 2, 9).toISOString() }),
      plan({ id: '2', createdAt: new Date(2026, 11, 1, 23, 59).toISOString() }),
      plan({ id: '1', createdAt: new Date(2026, 11, 1, 0, 1).toISOString() }),
    ]);
    expect(days.map((d) => [d.day, d.plans.map((p) => p.id)])).toEqual([
      ['2026-12-02', ['3']],
      ['2026-12-01', ['2', '1']],
    ]);
  });
  it('is empty without plans', () => expect(groupByDay([])).toEqual([]));
});

describe('plan edit list', () => {
  it('edits one task and leaves the input untouched', () => {
    const edited = editTask(tasks, 1, { title: 'B2' });
    expect(edited[1]).toEqual({ title: 'B2', brief: 'b', agentOrRole: 'qa' });
    expect(edited[0]).toBe(tasks[0]);
    expect(tasks[1].title).toBe('B');
  });
  it('removes by index', () => {
    expect(removeTask(tasks, 0).map((t) => t.title)).toEqual(['B']);
  });
  it("shifts later steps' waits when a step is removed (#136)", () => {
    const steps = [
      { title: 'A', brief: '', workflowId: 'w' },
      { title: 'B', brief: '', workflowId: 'w' },
      { title: 'C', brief: '', workflowId: 'w', after: [0, 1] },
    ];
    expect(removeTask(steps, 0)[1].after).toEqual([0]);
    expect(removeTask(steps, 1)[1].after).toEqual([0]);
  });
  it('an existing task confirms without a title and shows its key (#136)', () => {
    const existing = { title: '', brief: '', workflowId: 'w', taskId: 't', taskKey: 'ALP-4' };
    expect(canConfirm([existing], team)).toBe(true);
    expect(existingLabel(existing)).toBe('Existing task · ALP-4');
    expect(existingLabel({ ...existing, taskKey: null })).toBe('Existing task');
    expect(existingLabel(tasks[0])).toBeNull();
  });
  it('confirms only a non-empty list with titles', () => {
    expect(canConfirm(tasks, team)).toBe(true);
    expect(canConfirm([], team)).toBe(false);
    expect(canConfirm(editTask(tasks, 0, { title: '  ' }), team)).toBe(false);
  });
  it('labels the button with the count', () => {
    expect(createLabel(1)).toBe('Create 1 task');
    expect(createLabel(3)).toBe('Create 3 tasks');
  });
});

describe('assignee', () => {
  const agents = [{ id: 'a1', name: 'Ada' }];
  it('names an agent by id, else the role, else a workflow', () => {
    expect(assignee({ title: 't', brief: '', agentOrRole: 'a1' }, agents)).toBe('Ada');
    expect(assignee({ title: 't', brief: '', agentOrRole: 'dev' }, agents)).toBe('role dev');
    expect(assignee({ title: 't', brief: '', workflowId: 'w' }, agents)).toBe('a workflow');
  });
});

describe('startedTitles', () => {
  it('maps started task ids to their titles', () => {
    const p = plan({
      tasks,
      created: [
        { taskId: 't1', runId: 'r1' },
        { taskId: 't2', runId: 'r2' },
      ],
    });
    expect(startedTitles(p, ['t2'])).toEqual(['B']);
    expect(startedTitles(p, [])).toEqual([]);
  });
});

describe('ceoStatus', () => {
  it('thinks until the plan arrives or the run ends without one', () => {
    expect(ceoStatus(null, [], [])).toBeNull();
    expect(ceoStatus('r', [], [{ id: 'r', status: 'running' }])).toBe('thinking');
    expect(ceoStatus('r', [], [])).toBe('thinking');
    expect(ceoStatus('r', [plan({ runId: 'r' })], [{ id: 'r', status: 'running' }])).toBeNull();
    expect(ceoStatus('r', [], [{ id: 'r', status: 'failed' }])).toBe('no-plan');
  });
});
