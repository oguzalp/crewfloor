import { describe, it, expect } from 'vitest';
import {
  confirmPlanSchema,
  matchMention,
  planDecision,
  planTaskSchema,
  proposePlanSchema,
  type PlanFacts,
} from '../packages/shared/src/ceo';
import { namedKeys, nextTask, rankTasks, type CeoTask } from '../packages/shared/src/ceo-tasks';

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

describe('plan steps on existing tasks (#136)', () => {
  const task = '00000000-0000-4000-8000-0000000000aa';
  const flow = '00000000-0000-4000-8000-0000000000bb';
  const plan = (tasks: unknown[]) => proposePlanSchema.safeParse({ tasks });
  it('an existing task needs no title but still one target', () => {
    expect(planTaskSchema.safeParse({ taskId: task, workflowId: flow }).success).toBe(true);
    expect(planTaskSchema.safeParse({ taskId: task }).success).toBe(false);
    expect(planTaskSchema.safeParse({ agentOrRole: 'dev' }).success).toBe(false);
  });
  it('starts an existing task once', () => {
    expect(plan([{ taskId: task, workflowId: flow }]).success).toBe(true);
    expect(
      plan([
        { taskId: task, workflowId: flow },
        { taskId: task, agentOrRole: 'dev' },
      ]).success,
    ).toBe(false);
  });
  it('a step waits only on earlier steps and only through a workflow', () => {
    const first = { title: 'Build', workflowId: flow };
    expect(plan([first, { title: 'QA', workflowId: flow, after: [0] }]).success).toBe(true);
    expect(plan([first, { title: 'QA', agentOrRole: 'qa', after: [0] }]).success).toBe(false);
    expect(plan([{ title: 'QA', workflowId: flow, after: [0] }]).success).toBe(false);
    expect(plan([first, { taskId: task, workflowId: flow, after: [0] }]).success).toBe(false);
  });
});

describe('next-task rule (#136)', () => {
  const t = (over: Partial<CeoTask>): CeoTask => ({
    id: over.title ?? 'x',
    title: 'x',
    key: null,
    status: 'new',
    labels: [],
    milestone: null,
    createdAt: '2026-12-01T00:00:00Z',
    waitsOn: [],
    blocks: 0,
    busy: false,
    ...over,
  });
  it('prefers blockers, then the lowest milestone, then the oldest', () => {
    const tasks = [
      t({ title: 'new-no-ms', createdAt: '2026-12-03T00:00:00Z' }),
      t({ title: 'old-no-ms', createdAt: '2026-12-02T00:00:00Z' }),
      t({ title: 'ms2', milestone: 2 }),
      t({ title: 'ms1', milestone: 1 }),
      t({ title: 'blocker', blocks: 2, milestone: 9 }),
    ];
    expect(rankTasks(tasks).map((x) => x.title)).toEqual([
      'blocker',
      'ms1',
      'ms2',
      'old-no-ms',
      'new-no-ms',
    ]);
    expect(nextTask(tasks)?.title).toBe('blocker');
  });
  it('skips busy, waiting and blocked tasks', () => {
    const tasks = [
      t({ title: 'busy', blocks: 5, busy: true }),
      t({ title: 'waits', blocks: 5, waitsOn: ['Build'] }),
      t({ title: 'blocked', blocks: 5, status: 'blocked' }),
      t({ title: 'free', status: 'in_progress' }),
    ];
    expect(nextTask(tasks)?.title).toBe('free');
    expect(rankTasks(tasks)[0].title).toBe('free');
    expect(nextTask([tasks[0]])).toBeNull();
  });
});

describe('namedKeys (#136)', () => {
  const keys = ['ALP-444', '#12', 'ENG-1'];
  it('matches whole keys, any case, next to punctuation', () => {
    expect(namedKeys('pick up alp-444.', keys)).toEqual(['ALP-444']);
    expect(namedKeys('work on #12, then ENG-1', keys)).toEqual(['#12', 'ENG-1']);
  });
  it('never matches a longer key or a key inside a word', () => {
    expect(namedKeys('fix #123 and ENG-10 and XALP-444', keys)).toEqual([]);
  });
});
