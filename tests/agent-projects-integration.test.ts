import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';

const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('agents limited to projects, on PostgreSQL', () => {
  let sql: any, agents: any, service: any, steps: any, plans: any, context: any, archive: any;
  const tag = randomUUID().slice(0, 6);
  const role = `Limited ${tag}`;
  const home = randomUUID();
  const other = randomUUID();
  let limited: any, everywhere: any;
  const none = { all: false, departments: [], agents: [] };
  const pick = (projectId: string, name = role) =>
    sql.begin((tx: any) => steps.pickAgent(tx, name, none, projectId));
  const launch = (projectId: string, agentId: string) =>
    service.enqueueRun({ projectId, agentId, prompt: 'Do it' }, randomUUID());

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    agents = await import('../apps/api/src/agents');
    service = await import('../apps/api/src/service');
    steps = await import('../apps/api/src/workflow-steps');
    plans = await import('../apps/api/src/ceo-plans');
    context = await import('../apps/api/src/ceo-context');
    archive = await import('../apps/api/src/project-archive');
    for (const id of [home, other])
      await sql`INSERT INTO projects(id,name,path) VALUES(${id},${id},${'/test/' + id})`;
    const make = (name: string, projectIds: string[]) =>
      agents.createAgent({ name: `${name} ${tag}`, role, runtime: 'claude', projectIds });
    limited = await make('Home', [home]);
    everywhere = await make('Any', []);
  });
  afterAll(async () => {
    await sql`UPDATE runs SET status='cancelled' WHERE project_id IN ${sql([home, other])}`;
    await sql`UPDATE agents SET archived_at=now(), project_ids='{}' WHERE role=${role}`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('stores the projects and refuses one that does not exist', async () => {
    expect((await agents.getAgent(limited.id)).projectIds).toEqual([home]);
    expect(everywhere.projectIds).toEqual([]);
    await expect(agents.updateAgent(everywhere.id, { projectIds: [randomUUID()] })).rejects.toThrow(
      /Project not found/,
    );
  });

  it('runs only in its projects; an agent without a list runs anywhere', async () => {
    expect((await launch(home, limited.id)).status).toBe('queued');
    await expect(launch(other, limited.id)).rejects.toThrow(/does not work in this project/);
    expect((await launch(other, everywhere.id)).status).toBe('queued');
  });

  it('is picked by role only in its projects', async () => {
    expect((await pick(other)).id).toBe(everywhere.id);
    await agents.updateAgent(everywhere.id, { projectIds: [other] });
    expect((await pick(home)).id).toBe(limited.id);
    await agents.updateAgent(everywhere.id, { projectIds: [] });
  });

  it('is in the CEO context and plans of its projects only', async () => {
    expect(await context.ceoContext('', home)).toContain(limited.id);
    expect(await context.ceoContext('', other)).not.toContain(limited.id);
    const plan = (projectId: string) =>
      plans.storePlan({
        runId: null,
        source: 'ceo',
        projectId,
        message: 'm',
        summary: '',
        tasks: [{ title: `Plan ${randomUUID()}`, brief: '', agentOrRole: limited.name }],
      });
    expect((await plan(home)).tasks[0].agentOrRole).toBe(limited.id);
    const wrong = await plan(other);
    await expect(plans.confirmPlan(wrong.id, {})).rejects.toThrow(/in this project/);
    await plans.dismissPlan(wrong.id);
  });

  it('keeps a project an agent is limited to from being deleted', async () => {
    const id = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${id},'gone',${'/test/' + id})`;
    await agents.updateAgent(everywhere.id, { projectIds: [id] });
    await expect(archive.deleteProject(id)).rejects.toThrow(/take it off the agent first/);
    await agents.updateAgent(everywhere.id, { projectIds: [] });
    await archive.deleteProject(id);
    expect(await sql`SELECT 1 FROM projects WHERE id=${id}`).toHaveLength(0);
  });
});
