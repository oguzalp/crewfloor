import { describe, expect, it } from 'vitest';
import { planHires, proposePlanSchema } from '../packages/shared/src/index';
import { ceoStatus, createLabel, type CeoPlan } from '../apps/web/components/shell/lib/ceo';

const task = (agentOrRole: string) => ({ title: 'x', brief: '', agentOrRole });

describe('the CEO starts a project (#158)', () => {
  it('names hires, and points tasks at them by name, template or role', () => {
    const { hires, tasks } = planHires(
      [{ template: 'content-writer', name: 'Mina' }, { template: 'developer' }],
      [task('mina'), task('developer'), task('Content Marketer'), task('Researcher')],
      ['Developer', 'Mina'],
    );
    expect(hires).toEqual([
      { key: 'hire-1', template: 'content-writer', name: 'Mina 2' },
      { key: 'hire-2', template: 'developer', name: 'Developer 2' },
    ]);
    expect(tasks.map((t) => t.agentOrRole)).toEqual(['hire-1', 'hire-2', 'hire-1', 'Researcher']);
    expect(() => planHires([{ template: 'constructor' }], [], [])).toThrow('Unknown template');
  });

  it('takes one of tasks, goal and questions, at most four questions, hires only with tasks', () => {
    const ok = (body: object) => proposePlanSchema.safeParse(body).success;
    const q = { question: 'Who reads it?' };
    expect(ok({ questions: [q] })).toBe(true);
    expect(ok({ questions: [q, q, q, q, q] })).toBe(false);
    expect(ok({ questions: [q], tasks: [task('a')] })).toBe(false);
    expect(ok({ questions: [q], hires: [{ template: 'qa' }] })).toBe(false);
    expect(ok({ tasks: [task('a')], hires: [{ template: 'qa' }] })).toBe(true);
  });

  it('shows the CEO thinking for a start run nobody sent, until its card is there', () => {
    const run = { id: 'r', status: 'running', input: { ceoGoalId: 'g' } };
    expect(ceoStatus(null, [], [run])).toBe('thinking');
    expect(ceoStatus(null, [{ runId: 'r' } as CeoPlan], [run])).toBeNull();
    expect(ceoStatus(null, [], [{ ...run, status: 'failed' }])).toBeNull();
    expect(ceoStatus(null, [], [{ ...run, input: {} }])).toBeNull();
    expect(createLabel(2)).toBe('Create 2 tasks');
    expect(createLabel(1, 2)).toBe('Hire 2 agents and create 1 task');
  });
});
