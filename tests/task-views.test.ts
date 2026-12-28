import { describe, expect, it } from 'vitest';
import { taskCode } from '../apps/web/components/tasks/task-key.js';
import {
  groupByGoal,
  inGoal,
  NO_GOAL,
  sortTasks,
} from '../apps/web/components/tasks/task-views.js';

const task = (n: number, status: string, goalId: string | null = null) => ({
  id: `id-${n}`,
  title: `Task ${n}`,
  status,
  goalId,
  externalUrl: `https://linear.app/x/issue/WEB-${n}/t`,
});
const goals = [
  { id: 'old', title: 'Aged', status: 'done' },
  { id: 'beta', title: 'Beta', status: 'active' },
  { id: 'empty', title: 'Empty', status: 'active' },
];
const tasks = [
  task(10, 'done', 'beta'),
  task(9, 'new', 'beta'),
  task(2, 'blocked'),
  task(30, 'review', 'old'),
];
const codes = (rows: Record<string, any>[]) => rows.map((t) => taskCode(t).replace('WEB-', ''));

describe('task views (#226)', () => {
  it('sorts numbers as numbers, both ways', () => {
    expect(codes(sortTasks(tasks, goals, { key: 'code', desc: false }))).toEqual([
      '2',
      '9',
      '10',
      '30',
    ]);
    expect(codes(sortTasks(tasks, goals, { key: 'title', desc: true }))).toEqual([
      '30',
      '10',
      '9',
      '2',
    ]);
  });
  it('sorts by status in the order of the columns', () => {
    expect(codes(sortTasks(tasks, goals, { key: 'status', desc: false }))).toEqual([
      '9',
      '2',
      '30',
      '10',
    ]);
  });
  it('keeps tasks without a goal last, both ways', () => {
    expect(codes(sortTasks(tasks, goals, { key: 'goal', desc: false }))).toEqual([
      '30',
      '9',
      '10',
      '2',
    ]);
    expect(codes(sortTasks(tasks, goals, { key: 'goal', desc: true }))).toEqual([
      '9',
      '10',
      '30',
      '2',
    ]);
  });
  it('groups every task under its goal: active goals first, no goal last', () => {
    const groups = groupByGoal(tasks, goals);
    expect(groups.map((g) => [g.goal?.id ?? null, codes(g.tasks)])).toEqual([
      ['beta', ['9', '10']],
      ['empty', []],
      ['old', ['30']],
      [null, ['2']],
    ]);
  });
  it('filters by goal', () => {
    expect(codes(tasks.filter((t) => inGoal(t, 'beta')))).toEqual(['10', '9']);
    expect(codes(tasks.filter((t) => inGoal(t, NO_GOAL)))).toEqual(['2']);
    expect(tasks.filter((t) => inGoal(t, ''))).toHaveLength(4);
  });
  it('names a local task by the start of its id', () => {
    expect(taskCode({ id: '12345678-aaaa' })).toBe('TASK · 12345678');
  });
});
