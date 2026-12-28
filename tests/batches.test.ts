import { describe, it, expect } from 'vitest';
import {
  batchCreateSchema,
  itemStatusOf,
  nextItems,
  orderBatch,
  type BatchItemState,
  type BatchState,
} from '../packages/shared/src/batches';

const running: BatchState = {
  status: 'running',
  maxParallel: 2,
  maxEscalations: 2,
  escalations: 0,
  hold: null,
};
const items = (...statuses: BatchItemState['status'][]): BatchItemState[] =>
  statuses.map((status, position) => ({
    taskId: `t${position}`,
    position,
    priority: 'none',
    status,
  }));

describe('batchCreateSchema', () => {
  it('defaults to two parallel, two escalations and leaves hold labels to the setting', () => {
    const parsed = batchCreateSchema.parse({
      sourceId: '00000000-0000-4000-8000-000000000001',
      projectId: '00000000-0000-4000-8000-000000000002',
      workflowId: '00000000-0000-4000-8000-000000000003',
    });
    expect(parsed).toMatchObject({
      maxParallel: 2,
      maxEscalations: 2,
      filter: {},
      start: false,
    });
    // #106: omitted hold labels come from the `batchHoldLabels` setting, not a built-in pair.
    expect(parsed.excludeLabels).toBeUndefined();
    expect(batchCreateSchema.safeParse({ ...parsed, maxParallel: 0 }).success).toBe(false);
    expect(batchCreateSchema.safeParse({ ...parsed, filter: { owner: 'x' } }).success).toBe(false);
    // #154: a goal is a filter like the others.
    const goalId = '00000000-0000-4000-8000-000000000004';
    expect(batchCreateSchema.parse({ ...parsed, filter: { goalId } }).filter).toEqual({ goalId });
  });
});

describe('orderBatch', () => {
  it('orders by dependencies, ties by issue number, and reports the widest level', () => {
    const result = orderBatch([
      { taskId: 'c', number: 3, priority: 'none', dependsOn: [] },
      { taskId: 'a', number: 1, priority: 'none', dependsOn: ['d'] },
      { taskId: 'd', number: 4, priority: 'none', dependsOn: ['outside'] },
      { taskId: 'b', number: 2, priority: 'none', dependsOn: [] },
    ]);
    expect(result).toEqual({ order: ['b', 'c', 'd', 'a'], parallelism: 3 });
  });

  it('puts tasks without a number after numbered ones, in input order', () => {
    const result = orderBatch([
      { taskId: 'x', number: null, priority: 'none', dependsOn: [] },
      { taskId: 'y', number: null, priority: 'none', dependsOn: [] },
      { taskId: 'z', number: 9, priority: 'none', dependsOn: [] },
    ]);
    expect(result).toMatchObject({ order: ['z', 'x', 'y'] });
  });

  it('#227: puts a higher priority first, but never before what it depends on', () => {
    const result = orderBatch([
      { taskId: 'none', number: 1, priority: 'none', dependsOn: [] },
      { taskId: 'low', number: 2, priority: 'low', dependsOn: [] },
      { taskId: 'urgent', number: 5, priority: 'urgent', dependsOn: ['base'] },
      { taskId: 'high-9', number: 9, priority: 'high', dependsOn: [] },
      { taskId: 'high-3', number: 3, priority: 'high', dependsOn: [] },
      { taskId: 'base', number: 8, priority: 'medium', dependsOn: [] },
    ]);
    expect(result).toMatchObject({
      order: ['high-3', 'high-9', 'base', 'urgent', 'low', 'none'],
    });
  });

  it('returns a cycle instead of an order', () => {
    const result = orderBatch([
      { taskId: 'a', number: 1, priority: 'none', dependsOn: ['b'] },
      { taskId: 'b', number: 2, priority: 'none', dependsOn: ['a'] },
      { taskId: 'c', number: 3, priority: 'none', dependsOn: ['a'] },
    ]);
    expect('cycle' in result && [...result.cycle].sort()).toEqual(['a', 'b']);
  });
});

describe('nextItems', () => {
  it('fills free slots with ready items in position order', () => {
    expect(nextItems(running, items('pending', 'pending', 'pending'), {})).toEqual({
      start: ['t0', 't1'],
      pause: null,
      done: false,
    });
    expect(nextItems(running, items('running', 'waiting', 'pending'), {}).start).toEqual([]);
    expect(nextItems(running, items('running', 'done', 'pending'), {}).start).toEqual(['t2']);
  });

  it('#227: starts a task made urgent later first, unless it still waits for another', () => {
    const [a, b, c] = items('pending', 'pending', 'pending');
    const list = [a, b, { ...c, priority: 'urgent' as const }];
    expect(nextItems(running, list, {}).start).toEqual(['t2', 't0']);
    expect(nextItems(running, list, { t2: 1 }).start).toEqual(['t0', 't1']);
  });

  it('skips items whose dependencies are not done', () => {
    expect(nextItems(running, items('pending', 'pending'), { t0: 1 }).start).toEqual(['t1']);
    // #222: waiting for a person's review is no pause; without one the same items are blocked.
    expect(nextItems({ ...running, inReview: true }, items('done', 'pending'), { t1: 1 })).toEqual({
      start: [],
      pause: null,
      done: false,
    });
  });

  it('does not count escalated items against the parallel limit', () => {
    expect(nextItems(running, items('escalated', 'pending'), {}).start).toEqual(['t1']);
  });

  it('pauses at the escalation limit, on a hold, and when nothing can start', () => {
    const pending = items('pending');
    expect(nextItems({ ...running, escalations: 2 }, pending, {}).pause).toBe('escalations');
    expect(nextItems({ ...running, hold: 'kill_switch' }, pending, {}).pause).toBe('kill_switch');
    expect(nextItems({ ...running, hold: 'budget' }, pending, {}).pause).toBe('budget');
    expect(nextItems(running, pending, { t0: 1 }).pause).toBe('blocked');
    // A running item may finish the dependency: no pause yet.
    expect(nextItems(running, items('running', 'pending'), { t1: 1 }).pause).toBeNull();
  });

  it('is done when nothing is pending, waiting or running', () => {
    expect(nextItems(running, items('done', 'escalated', 'skipped'), {}).done).toBe(true);
    expect(nextItems({ ...running, escalations: 5 }, items('done'), {}).done).toBe(true);
  });

  it('does nothing unless running', () => {
    for (const status of ['draft', 'paused', 'done', 'cancelled'] as const)
      expect(nextItems({ ...running, status }, items('pending'), {})).toEqual({
        start: [],
        pause: null,
        done: false,
      });
  });
});

describe('itemStatusOf', () => {
  it('maps instance states; a wait for a human is an escalation', () => {
    expect(itemStatusOf({ status: 'running', reason: null }).status).toBe('running');
    expect(itemStatusOf({ status: 'waiting', reason: 'no_agent' }).status).toBe('waiting');
    // #66: a merge gate waiting for running checks tries again on its own.
    expect(itemStatusOf({ status: 'waiting', reason: 'checks' })).toEqual({
      status: 'waiting',
      reason: 'checks',
    });
    // #100: a step waiting for the provider's usage limit resumes on its own.
    expect(itemStatusOf({ status: 'waiting', reason: 'provider_limit' })).toEqual({
      status: 'waiting',
      reason: 'provider_limit',
    });
    expect(itemStatusOf({ status: 'waiting', reason: 'budget' })).toEqual({
      status: 'escalated',
      reason: 'budget',
    });
    expect(itemStatusOf({ status: 'escalated', reason: 'loop_limit' }).status).toBe('escalated');
    expect(itemStatusOf({ status: 'done', reason: null }).status).toBe('done');
    expect(itemStatusOf({ status: 'cancelled', reason: null })).toEqual({
      status: 'skipped',
      reason: 'stopped',
    });
  });
});
