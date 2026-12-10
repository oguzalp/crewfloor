import { describe, it, expect } from 'vitest';
import {
  confirmPlanSchema,
  matchMention,
  planDecision,
  planTaskSchema,
  proposePlanSchema,
  type PlanFacts,
} from '../packages/shared/src/ceo';

const fact = (
  over: Partial<PlanFacts> = {},
  project: Partial<PlanFacts['project']> = {},
): PlanFacts => ({
  title: 'Write note',
  project: { name: 'App', autoConfirm: true, limit: 5, ...project },
  targetFound: true,
  held: false,
  ...over,
});

describe('planDecision (#51 auto-confirm)', () => {
  it('creates a plan within the limit without the card', () => {
    expect(planDecision([fact(), fact()])).toEqual({ auto: true });
  });
  it.each([
    [
      'a project with the setting off',
      [fact({}, { autoConfirm: false })],
      /asks before creating plans/,
    ],
    [
      'a plan over the limit',
      Array.from({ length: 3 }, () => fact({}, { limit: 2 })),
      /plan has 3 tasks, limit 2/,
    ],
    ['a missing target', [fact({ targetFound: false })], /no available agent or enabled workflow/],
    ['a paused target', [fact({ held: true })], /paused agent or department/],
  ])('asks for %s', (_name, tasks, reason) => {
    const d = planDecision(tasks);
    expect(d.auto).toBe(false);
    expect((d as { reason: string }).reason).toMatch(reason);
  });
  it('uses the smallest limit among the projects', () => {
    const tasks = [fact({}, { limit: 5 }), fact({}, { limit: 1, name: 'Small' })];
    expect(planDecision(tasks)).toMatchObject({ auto: false, reason: 'plan has 2 tasks, limit 1' });
  });
});

describe('matchMention', () => {
  const agents = [{ name: 'Ada' }, { name: 'Ada Lovelace' }, { name: 'Quinn' }];
  it('matches the longest name and returns the rest', () => {
    expect(matchMention('@Ada Lovelace fix the login', agents)).toEqual({
      agent: { name: 'Ada Lovelace' },
      rest: 'fix the login',
    });
    expect(matchMention('@ada fix it', agents)?.agent.name).toBe('Ada');
  });
  it('needs a known name, a word boundary and some work', () => {
    expect(matchMention('fix @Ada', agents)).toBeNull();
    expect(matchMention('@Adam fix it', agents)).toBeNull();
    expect(matchMention('@Quinn', agents)).toBeNull();
    expect(matchMention('@Nobody do x', agents)).toBeNull();
  });
});

describe('plan schemas', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  it('needs exactly one target per task', () => {
    expect(planTaskSchema.safeParse({ title: 'x', agentOrRole: 'dev' }).success).toBe(true);
    expect(planTaskSchema.safeParse({ title: 'x', workflowId: id }).success).toBe(true);
    expect(planTaskSchema.safeParse({ title: 'x' }).success).toBe(false);
    expect(
      planTaskSchema.safeParse({ title: 'x', agentOrRole: 'dev', workflowId: id }).success,
    ).toBe(false);
  });
  it('bounds a plan to 1-20 tasks', () => {
    expect(proposePlanSchema.safeParse({ tasks: [] }).success).toBe(false);
    expect(confirmPlanSchema.safeParse({}).success).toBe(true);
  });
});
