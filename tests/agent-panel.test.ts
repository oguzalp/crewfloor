import { describe, it, expect } from 'vitest';
import {
  agentState,
  budgetState,
  runsSince,
  worksOn,
} from '../apps/web/components/agents/agent-panel-data';

describe('agentState', () => {
  it('shows Paused over any active run', () => {
    expect(agentState({ status: 'running' }, true)).toEqual({ text: 'Paused', variant: 'paused' });
  });
  it('names the active run, amber while it waits for approval, else Idle', () => {
    expect(agentState({ status: 'running' }, false)).toEqual({
      text: 'running',
      variant: 'working',
    });
    expect(agentState({ status: 'waiting_approval' }, false)).toEqual({
      text: 'Needs approval',
      variant: 'waiting',
    });
    expect(agentState(undefined, false)).toEqual({ text: 'Idle', variant: 'idle' });
  });
});

describe('runsSince', () => {
  it('counts runs created at or after the month start only', () => {
    const from = new Date('2026-11-01T00:00:00+01:00');
    const runs = [
      { createdAt: '2026-11-20T10:00:00Z' },
      { createdAt: '2026-10-31T23:00:00Z' },
      { createdAt: '2026-10-31T22:59:59Z' },
    ];
    expect(runsSince(runs, from)).toBe(2);
  });
});

describe('budgetState', () => {
  it('warns at the threshold and blocks at the limit', () => {
    expect(budgetState(7.99, 10, 80)).toBe('ok');
    expect(budgetState(8, 10, 80)).toBe('warn');
    expect(budgetState(10, 10, 80)).toBe('blocked');
  });
  it('blocks a zero limit', () => {
    expect(budgetState(0, 0, 80)).toBe('blocked');
  });
});

describe('worksOn', () => {
  const goals = [
    { id: 'g1', title: 'Launch', status: 'active', doneCount: 1, taskCount: 3 },
    { id: 'g2', title: 'Old', status: 'dropped', doneCount: 0, taskCount: 1 },
    { id: 'g3', title: 'Other', status: 'active', doneCount: 0, taskCount: 2 },
  ];
  const tasks = [
    { id: 't1', goalId: 'g1' },
    { id: 't2', goalId: 'g2' },
    { id: 't3', goalId: null },
  ];
  it('lists the active goals of the tasks the agent ran, with progress', () => {
    const runs = [{ taskId: 't1' }, { taskId: 't1' }, { taskId: 't2' }, { taskId: 't3' }, {}];
    expect(worksOn(runs, tasks, goals)).toBe('Launch 1/3');
  });
  it('is empty without goal-linked tasks', () => {
    expect(worksOn([{ taskId: 't3' }], tasks, goals)).toBe('');
  });
});
