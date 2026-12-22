import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Goals on PostgreSQL', () => {
  let sql: any, goals: any, tasks: any, service: any;
  const projectId = randomUUID();
  const progress = async (id: string) => {
    const goal = (await goals.listGoals()).find((g: any) => g.id === id);
    return `${goal.doneCount}/${goal.taskCount}`;
  };
  const linkedTasks = async (goalId: string) => {
    const ids = [];
    for (const title of ['One', 'Two', 'Three']) {
      const [row] = await sql`INSERT INTO tasks(title) VALUES(${title}) RETURNING id`;
      await tasks.patchTask(row.id, { goalId });
      ids.push(row.id as string);
    }
    return ids;
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    goals = await import('../apps/api/src/goals');
    tasks = await import('../apps/api/src/task-sources');
    service = await import('../apps/api/src/service');
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'goals',${'/test/' + projectId})`;
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('creates, updates and validates goals', async () => {
    const goal = await goals.createGoal({
      projectId,
      title: '  Ship v1 ',
      targetDate: '2027-01-31',
    });
    expect(goal).toMatchObject({
      title: 'Ship v1',
      description: '',
      status: 'active',
      targetDate: '2027-01-31',
    });
    const done = await goals.updateGoal(goal.id, { status: 'done' });
    expect(done).toMatchObject({ status: 'done', title: 'Ship v1', targetDate: '2027-01-31' });
    await expect(goals.createGoal({ projectId, title: '' })).rejects.toThrow();
    await expect(goals.updateGoal(goal.id, { status: 'paused' })).rejects.toThrow();
    await expect(goals.updateGoal(randomUUID(), { title: 'x' })).rejects.toThrow('Goal not found');
    await expect(goals.deleteGoal(randomUUID())).rejects.toThrow('Goal not found');
  });

  it('belongs to one project; with several and none named it is refused (#154)', async () => {
    const other = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${other},'goals 2',${'/test/' + other})`;
    await expect(goals.createGoal({ title: 'Where?' })).rejects.toThrow('Choose a project');
    await expect(goals.createGoal({ title: 'x', projectId: randomUUID() })).rejects.toThrow(
      'Project not found',
    );
    const goal = await goals.createGoal({ title: 'Here', projectId });
    expect(goal.projectId).toBe(projectId);
    expect(await goals.updateGoal(goal.id, { projectId: other })).toMatchObject({
      projectId: other,
    });
  });

  it('counts done tasks over linked tasks: 0/3, then 1/3', async () => {
    const goal = await goals.createGoal({ projectId, title: 'Progress' });
    const [first] = await linkedTasks(goal.id);
    expect(await progress(goal.id)).toBe('0/3');
    await tasks.patchTask(first, { status: 'done' });
    expect(await progress(goal.id)).toBe('1/3');
    await tasks.patchTask(first, { goalId: null });
    expect(await progress(goal.id)).toBe('0/2');
    const empty = await goals.createGoal({ projectId, title: 'Empty' });
    expect(await progress(empty.id)).toBe('0/0');
  });

  it('refuses a link to a missing goal', async () => {
    const [row] = await sql`INSERT INTO tasks(title) VALUES('Orphan') RETURNING id`;
    await expect(tasks.patchTask(row.id, { goalId: randomUUID() })).rejects.toThrow(
      'Goal not found',
    );
  });

  it('deleting a goal unlinks its tasks and keeps them', async () => {
    const goal = await goals.createGoal({ projectId, title: 'Doomed' });
    const ids = await linkedTasks(goal.id);
    await goals.deleteGoal(goal.id);
    const rows = await sql`SELECT goal_id FROM tasks WHERE id IN ${sql(ids)}`;
    expect(rows).toHaveLength(3);
    expect(rows.every((r: any) => r.goal_id === null)).toBe(true);
  });

  it('a run for a linked task carries the goal in its launch prompt', async () => {
    await sql`UPDATE runs SET status='completed' WHERE status NOT IN ('completed','failed','cancelled','interrupted')`;
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date().toISOString() })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    const goal = await goals.createGoal({
      projectId,
      title: 'Faster onboarding',
      description: 'Cut\nsetup',
    });
    const [taskId] = await linkedTasks(goal.id);
    const run = await service.enqueueRun({ projectId, taskId, provider: 'codex', prompt: 'Do it' });
    await service.dispatch();
    const [command] =
      await sql`SELECT payload FROM commands WHERE run_id=${run.id} AND type='launch'`;
    expect(command.payload.prompt).toBe('Goal: Faster onboarding (Cut setup)\n\nDo it');
    // The stored run keeps the prompt the user wrote.
    expect((await sql`SELECT prompt FROM runs WHERE id=${run.id}`)[0].prompt).toBe('Do it');
    await sql`UPDATE runs SET status='completed' WHERE id=${run.id}`;
  });
});
