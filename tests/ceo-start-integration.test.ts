import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';

const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('the CEO starts a new project (#158)', () => {
  let sql: any, start: any, plans: any, ceoId: string, routerId: string;
  const suffix = randomUUID().slice(0, 6);
  const projects: string[] = [];

  const setup = async (description = 'Reach 100 readers with a weekly post') => {
    const projectId = randomUUID();
    projects.push(projectId);
    await sql`INSERT INTO projects(id,name,path,run_in_place) VALUES(${projectId},${'start ' + projectId},${'/test/' + projectId},true)`;
    const [goal] = await sql`INSERT INTO goals(title,description,project_id)
      VALUES('Reach 100 readers',${description},${projectId}) RETURNING id`;
    return { projectId, goalId: goal.id as string };
  };
  const cards = (projectId: string) =>
    sql`SELECT * FROM ceo_plans WHERE project_id=${projectId} ORDER BY created_at`;
  const runsOf = (projectId: string) =>
    sql`SELECT * FROM runs WHERE project_id=${projectId} ORDER BY created_at`;
  const tasksOf = (goalId: string) => sql`SELECT * FROM tasks WHERE goal_id=${goalId}`;
  const asRun = (row: any) => ({ ...row, agentId: row.agent_id, projectId: row.project_id });
  const started = async () => {
    const s = await setup();
    await start.startProjectCeo(s.projectId);
    const [run] = await runsOf(s.projectId);
    return { ...s, run: asRun(run) };
  };
  const fail = async (runId: string, error: string) => {
    const { db } = await import('../apps/api/src/db');
    const { noteStartWithoutPlan } = await import('../apps/api/src/ceo-blocked');
    await sql`UPDATE runs SET status='failed', error=${error} WHERE id=${runId}`;
    await db.transaction((tx) => noteStartWithoutPlan(tx, runId));
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    start = await import('../apps/api/src/ceo-start');
    plans = await import('../apps/api/src/ceo-plans');
    ceoId = await (await import('../apps/api/src/ceo')).ensureCeo();
    [{ id: routerId }] =
      await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'Start router ' + suffix},'openrouter_key','CREWFLOOR_TEST_START_KEY') RETURNING id`;
    await sql`UPDATE agents SET connection_id=${routerId} WHERE id=${ceoId} AND connection_id IS NULL`;
  });
  afterAll(async () => {
    await sql`UPDATE runs SET status='completed' WHERE project_id IN ${sql(projects)} AND status='queued'`;
    await sql`UPDATE agents SET archived_at=now() WHERE name LIKE ${'%' + suffix}`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('queues one CEO run for the goal, however often it is started', async () => {
    const { projectId, goalId, run } = await started();
    expect(run).toMatchObject({ status: 'queued', agent_id: ceoId });
    expect(run.input).toMatchObject({ ceoGoalId: goalId, ceoAnswers: [] });
    expect(run.prompt).toContain('Reach 100 readers with a weekly post');
    expect(run.prompt).toContain('content-writer');
    expect(run.prompt).not.toMatch(/credential/i);
    await start.startProjectCeo(projectId);
    expect(await runsOf(projectId)).toHaveLength(1);
    expect(await cards(projectId)).toHaveLength(0);
  });

  it('a project without a goal starts nothing', async () => {
    const { projectId, goalId } = await setup();
    await sql`DELETE FROM goals WHERE id=${goalId}`;
    await start.startProjectCeo(projectId);
    expect(await runsOf(projectId)).toHaveLength(0);
  });

  it('asks once; the answers start one more run, which must propose', async () => {
    const { projectId, run } = await started();
    const questions = [{ question: 'Who reads it?', options: ['Everyone'] }, { question: 'Tone?' }];
    const asked = await plans.proposePlan(run, { questions });
    expect(asked.status).toBe('waiting');
    await expect(plans.confirmPlan(asked.planId, {})).rejects.toThrow('Answer the questions');
    await expect(start.answerQuestions(asked.planId, { answers: ['x'] })).rejects.toThrow(
      'every question',
    );
    const both = await Promise.all([
      start.answerQuestions(asked.planId, { answers: ['Everyone', ''] }),
      start.answerQuestions(asked.planId, { answers: ['Everyone', ''] }),
    ]);
    expect(both.map((p) => p.status)).toEqual(['answered', 'answered']);
    const runs = await runsOf(projectId);
    expect(runs).toHaveLength(2);
    expect(runs[1].prompt).toContain('Who reads it?\n  Answer: Everyone');
    expect(runs[1].prompt).toContain('Answer: no preference, you decide');
    await expect(plans.proposePlan(asRun(runs[1]), { questions })).rejects.toThrow(
      'already answered',
    );
    const plan = await plans.proposePlan(asRun(runs[1]), {
      tasks: [{ title: 'Plan', agentOrRole: 'nobody' }],
    });
    expect(plan.status).toBe('waiting');
  });

  it('questions are refused for an ordinary message', async () => {
    const { run } = await started();
    const plain = { ...run, input: { ceoMessage: 'hi' } };
    await expect(plans.proposePlan(plain, { questions: [{ question: 'Why?' }] })).rejects.toThrow(
      'Only a new project',
    );
  });

  it('hires and creates the linked tasks together, once, in the order of the plan', async () => {
    const { projectId, goalId, run } = await started();
    // Allowing plans without asking does not allow hiring.
    await sql`UPDATE projects SET auto_confirm_plans=true WHERE id=${projectId}`;
    const { planId, note } = await plans.proposePlan(run, {
      hires: [{ template: 'content-writer', name: `Mina ${suffix}` }, { template: 'sales' }],
      tasks: [
        { title: 'Outline', agentOrRole: `Mina ${suffix}` },
        { title: 'First post', brief: 'Write it', agentOrRole: 'content-writer' },
      ],
    });
    expect(note).toContain('hiring agents always asks first');
    expect(await tasksOf(goalId)).toHaveLength(0);
    expect(await sql`SELECT 1 FROM agents WHERE name=${`Mina ${suffix}`}`).toHaveLength(0);

    const [card] = await cards(projectId);
    const kept = { tasks: card.tasks, hires: [{ key: 'hire-1', name: `Nora ${suffix}` }] };
    const plan = await plans.confirmPlan(planId, kept);
    await plans.confirmPlan(planId, kept);
    const agents = await sql`SELECT * FROM agents WHERE name LIKE ${'%' + suffix}`;
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ name: `Nora ${suffix}`, runtime: 'openrouter' });
    expect(agents[0].connection_id).toBeTruthy();
    expect(agents[0].permissions).toHaveProperty('write');
    expect(plan.hires).toEqual([expect.objectContaining({ key: 'hire-1', agentId: agents[0].id })]);
    expect(await tasksOf(goalId)).toHaveLength(2);
    const [, first, second] = await runsOf(projectId);
    expect(first).toMatchObject({ prompt: 'Outline', agent_id: agents[0].id });
    expect(second.prompt).toBe('First post\n\nWrite it');
    expect(+first.created_at).toBeLessThanOrEqual(+second.created_at);
  });

  it('a hire that fails creates no task, and a task that fails hires nobody', async () => {
    const { goalId, run } = await started();
    const { planId } = await plans.proposePlan(run, {
      hires: [{ template: 'content-writer', name: `Otto ${suffix}` }],
      tasks: [
        { title: 'Post', agentOrRole: `Otto ${suffix}` },
        { title: 'Review', agentOrRole: 'nobody has this role' },
      ],
    });
    const [ceo] = await sql`SELECT name FROM agents WHERE id=${ceoId}`;
    await expect(
      plans.confirmPlan(planId, { hires: [{ key: 'hire-1', name: ceo.name }] }),
    ).rejects.toThrow('already called');
    await expect(plans.confirmPlan(planId, { hires: [] })).rejects.toThrow('you removed');
    await expect(plans.confirmPlan(planId, {})).rejects.toThrow('No active agent has the role');
    expect(await tasksOf(goalId)).toHaveLength(0);
    expect(await sql`SELECT 1 FROM agents WHERE name=${`Otto ${suffix}`}`).toHaveLength(0);
  });

  it('a CEO that cannot start leaves a card with the reason; Try again starts it', async () => {
    const { projectId } = await setup();
    const [before] = await sql`SELECT connection_id, runtime FROM agents WHERE id=${ceoId}`;
    // A runtime that needs a connection, without one, and none to fill in.
    const kinds =
      await sql`UPDATE connections SET kind='anthropic_key' WHERE kind='openrouter_key' RETURNING id`;
    await sql`UPDATE agents SET connection_id=NULL WHERE id=${ceoId}`;
    try {
      await start.startProjectCeo(projectId);
      const [card] = await cards(projectId);
      expect(card).toMatchObject({ status: 'blocked', run_id: null });
      expect(card.reason).toContain('OpenRouter connection');
      expect(await start.retryStart(card.id)).toMatchObject({ status: 'blocked' });
    } finally {
      await sql`UPDATE connections SET kind='openrouter_key' WHERE id IN ${sql(kinds.map((k: any) => k.id))}`;
    }
    // The connection that is there now is filled in on the CEO.
    const [card] = await cards(projectId);
    expect(await start.retryStart(card.id)).toEqual({ id: card.id, status: 'restarted' });
    expect(await cards(projectId)).toHaveLength(0);
    expect(await runsOf(projectId)).toHaveLength(1);
    await sql`UPDATE agents SET connection_id=${before.connection_id} WHERE id=${ceoId}`;
  });

  it('a start run that ends without a plan leaves one card, which keeps the answers', async () => {
    const { projectId, run } = await started();
    const asked = await plans.proposePlan(run, { questions: [{ question: 'Tone?' }] });
    await fail(run.id, 'late');
    expect(await cards(projectId)).toHaveLength(1);
    await start.answerQuestions(asked.planId, { answers: ['Warm'] });
    const second = (await runsOf(projectId))[1];
    await fail(second.id, 'model not found');
    const card = (await cards(projectId))[1];
    expect(card).toMatchObject({ status: 'blocked', reason: 'model not found' });
    await start.retryStart(card.id);
    expect((await runsOf(projectId))[2].prompt).toContain('Answer: Warm');
    // An ordinary run leaves nothing.
    const [other] = await sql`INSERT INTO runs(project_id,provider,prompt,input,status)
      VALUES(${projectId},'claude','x','{}','failed') RETURNING id`;
    await fail(other.id, 'x');
    expect(await cards(projectId)).toHaveLength(1);
  });
});
