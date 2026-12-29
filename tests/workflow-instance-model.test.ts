import { describe, expect, it } from 'vitest';
import {
  loopsUsed,
  needsYou,
  openState,
  sortOpen,
  workflowHref,
  type InstanceRow,
} from '../apps/web/components/workflows/instance-model';

const instance = (extra: Partial<InstanceRow> = {}): InstanceRow => ({
  id: 'i1',
  taskId: 't1',
  currentStepId: 's1',
  currentRunId: 'r1',
  status: 'running',
  reason: null,
  loops: {},
  ...extra,
});
const live = {
  approvals: [] as object[],
  runs: [{ id: 'r1', agentId: 'a1', status: 'running' }],
  agents: [{ id: 'a1', name: 'Linus' }],
};

describe('open tasks of a workflow (#239)', () => {
  it('says who works, who needs an answer and what a task waits for', () => {
    expect(openState(instance(), live)).toEqual({ kind: 'running', text: 'Linus is working' });
    expect(openState(instance(), { ...live, approvals: [{ runId: 'r1' }] })).toEqual({
      kind: 'ask',
      text: 'Linus needs your answer',
    });
    expect(openState(instance({ status: 'waiting', reason: 'checks' }), live)).toEqual({
      kind: 'waiting',
      text: 'Waiting for checks',
    });
    const queued = { ...live, runs: [{ id: 'r1', agentId: 'a1', status: 'queued' }] };
    expect(openState(instance(), queued).text).toBe('Waiting for Linus');
    // A merge step runs no agent.
    expect(openState(instance({ currentRunId: null }), live).text).toBe('Running');
  });

  it('counts a stop, and a wait that only a person ends, as needing you', () => {
    const stopped = openState(instance({ status: 'escalated', reason: 'loop_limit' }), live);
    expect(stopped).toEqual({ kind: 'stopped', text: 'Loop limit reached' });
    const files = openState(instance({ status: 'waiting', reason: 'deliverables' }), live);
    expect(files.kind).toBe('stopped');
    expect([stopped, files].every(needsYou)).toBe(true);
    expect(needsYou(openState(instance(), live))).toBe(false);
  });

  it('finds an approval on any branch of a parallel step', () => {
    const branches = ['r1', 'r2'].map((runId) => ({
      branch: runId,
      runId,
      status: 'running',
      outcome: null,
    }));
    expect(openState(instance({ branches }), live).text).toBe('2 branches');
    const asks = openState(instance({ branches }), { ...live, approvals: [{ runId: 'r2' }] });
    expect(asks.kind).toBe('ask');
  });

  it('puts those that need you first and keeps the order otherwise', () => {
    const rows = (['waiting', 'running', 'stopped', 'ask', 'running'] as const).map((kind, id) => ({
      id,
      state: { kind, text: '' },
    }));
    expect(sortOpen(rows).map((r) => r.id)).toEqual([3, 2, 1, 4, 0]);
  });

  it('adds up loops and links to a view', () => {
    expect(loopsUsed({ Develop: 2, QA: 1 })).toBe(3);
    expect(workflowHref('w1')).toBe('/workflows/w1');
    expect(workflowHref('w1', 'finished')).toBe('/workflows/w1?view=finished');
  });
});
