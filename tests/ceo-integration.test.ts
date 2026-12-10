import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like the other integration tests: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('CEO plans on PostgreSQL (#51a)', () => {
  let sql: any, ceo: any, plans: any;
  let projectId: string, role: string, ceoId: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const agent = async (name: string, agentRole = role) =>
    (
      await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs) VALUES(${name + ' ' + randomUUID().slice(0, 4)},${agentRole},'claude',${sql.json(permissions)},8) RETURNING id, name`
    )[0];
  /** A CEO run as the platform route sees it. */
  const ceoRun = async (message = 'Ship dark mode') => {
    const id = randomUUID();
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,agent_id)
      VALUES(${id},${projectId},'openrouter','ctx','running',${sql.json({ ceoMessage: message })},${ceoId})`;
    const row = (await sql`SELECT * FROM runs WHERE id=${id}`)[0];
    return { ...row, agentId: row.agent_id, projectId: row.project_id };
  };
  const setProject = (auto: boolean, limit = 5) =>
    sql`UPDATE projects SET auto_confirm_plans=${auto}, plan_task_limit=${limit} WHERE id=${projectId}`;
  const titled = (title: string) => sql`SELECT * FROM tasks WHERE title=${title}`;
  const runOf = async (taskId: string) =>
    (await sql`SELECT * FROM runs WHERE task_id=${taskId}`)[0];

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    ceo = await import('../apps/api/src/ceo');
    plans = await import('../apps/api/src/ceo-plans');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'ceo',${'/test/' + projectId})`;
    ceoId = await ceo.ensureCeo();
    // After another suite's rollback(0) no OpenRouter connection exists, and the CEO needs one.
    const [router] =
      await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'CEO router ' + projectId},'openrouter_key','CREWFLOOR_TEST_CEO_KEY') RETURNING id`;
    await sql`UPDATE agents SET connection_id=${router.id} WHERE id=${ceoId} AND connection_id IS NULL`;
  });
  beforeEach(async () => {
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
    await setProject(false);
    role = 'Dev ' + randomUUID().slice(0, 6);
    await agent('Ada');
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('a message starts a CEO run whose context holds names and titles, never secrets', async () => {
    await sql`INSERT INTO tasks(title) VALUES('Fix the login form')`;
    const [secretAgent] =
      await sql`UPDATE agents SET instructions='SECRET-INSTRUCTIONS' WHERE role=${role} RETURNING id`;
    expect(secretAgent).toBeTruthy();
    const { runId } = await ceo.sendMessage({ message: 'Ship dark mode', projectId });
    const run = (await sql`SELECT * FROM runs WHERE id=${runId}`)[0];
    expect(run).toMatchObject({ status: 'queued', agent_id: ceoId });
    expect(run.input.ceoMessage).toBe('Ship dark mode');
    expect(run.prompt).toContain('Fix the login form');
    expect(run.prompt).toContain(role);
    expect(run.prompt).not.toContain('SECRET-INSTRUCTIONS');
    expect(run.prompt).not.toMatch(/credential|token/i);
    expect(await sql`SELECT 1 FROM ceo_plans WHERE run_id=${runId}`).toHaveLength(0);
  });

  it('a plan creates no task until confirmed, then once', async () => {
    const title = 'Dark mode ' + randomUUID();
    const run = await ceoRun();
    const reply = await plans.proposePlan(run, {
      tasks: [{ title, brief: 'Do it', agentOrRole: role }],
    });
    expect(reply.status).toBe('waiting');
    expect(await titled(title)).toHaveLength(0);

    const plan = await plans.confirmPlan(reply.planId, {});
    expect(plan.status).toBe('confirmed');
    const [task] = await titled(title);
    expect(await runOf(task.id)).toMatchObject({ status: 'queued', prompt: `${title}\n\nDo it` });
    await plans.confirmPlan(reply.planId, {});
    expect(await titled(title)).toHaveLength(1);
  });

  it('confirming takes the edited list', async () => {
    const [a, b] = ['A ' + randomUUID(), 'B ' + randomUUID()];
    const reply = await plans.proposePlan(await ceoRun(), {
      tasks: [
        { title: a, agentOrRole: role },
        { title: b, agentOrRole: role },
      ],
    });
    await plans.confirmPlan(reply.planId, { tasks: [{ title: b, agentOrRole: role }] });
    expect(await titled(a)).toHaveLength(0);
    expect(await titled(b)).toHaveLength(1);
  });

  it('only the CEO agent may propose, and only once per run', async () => {
    const [other] = await sql`SELECT id FROM agents WHERE role=${role} LIMIT 1`;
    const run = await ceoRun();
    await sql`UPDATE runs SET agent_id=${other.id} WHERE id=${run.id}`;
    await expect(
      plans.proposePlan(
        { ...run, agentId: other.id },
        { tasks: [{ title: 'x', agentOrRole: role }] },
      ),
    ).rejects.toThrow(/Only the CEO/);
    const again = await ceoRun();
    await plans.proposePlan(again, { tasks: [{ title: 'x', agentOrRole: role }] });
    await expect(
      plans.proposePlan(again, { tasks: [{ title: 'y', agentOrRole: role }] }),
    ).rejects.toThrow(/already proposed/);
  });

  it('auto-confirms within the limit and falls back to the card with the reason', async () => {
    await setProject(true, 2);
    const title = 'Auto ' + randomUUID();
    const done = await plans.proposePlan(await ceoRun(), { tasks: [{ title, agentOrRole: role }] });
    expect(done.status).toBe('created');
    expect(await titled(title)).toHaveLength(1);

    const many = await plans.proposePlan(await ceoRun(), {
      tasks: [1, 2, 3].map((n) => ({ title: `Over ${n} ${randomUUID()}`, agentOrRole: role })),
    });
    expect(many.status).toBe('waiting');
    expect(many.note).toContain('plan has 3 tasks, limit 2');
    const listed = (await plans.listPlans()).find((p: any) => p.id === many.planId);
    expect(listed).toMatchObject({ status: 'proposed', auto: false });
  });

  it('never auto-confirms with the setting off, for a paused agent or a role nobody has', async () => {
    const off = await plans.proposePlan(await ceoRun(), {
      tasks: [{ title: 'Off ' + randomUUID(), agentOrRole: role }],
    });
    expect(off.status).toBe('waiting');
    await setProject(true);
    const none = await plans.proposePlan(await ceoRun(), {
      tasks: [{ title: 'None', agentOrRole: 'nobody-' + randomUUID() }],
    });
    expect(none.note).toContain('no available agent');
    await sql`INSERT INTO settings(key,value) VALUES('killSwitch',${sql.json({ all: true, departments: [], agents: [] })})
      ON CONFLICT (key) DO UPDATE SET value=excluded.value`;
    const paused = await plans.proposePlan(await ceoRun(), {
      tasks: [{ title: 'Paused', agentOrRole: role }],
    });
    expect(paused.status).toBe('waiting');
  });

  it('@Name creates one task for that agent without a CEO run', async () => {
    const before = (await sql`SELECT count(*)::int AS n FROM runs WHERE agent_id=${ceoId}`)[0].n;
    const work = 'fix the footer ' + randomUUID();
    const [named] = await sql`SELECT name FROM agents WHERE role=${role} LIMIT 1`;
    const { plan, runId } = await ceo.sendMessage({ message: `@${named.name} ${work}`, projectId });
    expect(runId).toBeUndefined();
    expect(plan).toMatchObject({ source: 'direct', status: 'confirmed', run_id: null });
    expect(await titled(work)).toHaveLength(1);
    expect((await sql`SELECT count(*)::int AS n FROM runs WHERE agent_id=${ceoId}`)[0].n).toBe(
      before,
    );
  });

  it('dismiss creates nothing; undo cancels only runs that have not started', async () => {
    const dismissed = await plans.proposePlan(await ceoRun(), {
      tasks: [{ title: 'Nope ' + randomUUID(), agentOrRole: role }],
    });
    await plans.dismissPlan(dismissed.planId);
    await expect(plans.confirmPlan(dismissed.planId, {})).rejects.toThrow(/already dismissed/);

    const [t1, t2] = ['One ' + randomUUID(), 'Two ' + randomUUID()];
    const reply = await plans.proposePlan(await ceoRun(), {
      tasks: [
        { title: t1, agentOrRole: role },
        { title: t2, agentOrRole: role },
      ],
    });
    await plans.confirmPlan(reply.planId, {});
    const [task2] = await titled(t2);
    await sql`UPDATE runs SET status='running' WHERE task_id=${task2.id}`;
    const result = await plans.undoPlan(reply.planId);
    expect(result).toMatchObject({ cancelled: 1, started: [task2.id] });
    const [task1] = await titled(t1);
    expect((await runOf(task1.id)).status).toBe('cancelled');
    expect((await runOf(task2.id)).status).toBe('running');
    expect(await plans.undoPlan(reply.planId)).toEqual({ cancelled: 0, started: [] });
  });

  it('a workflow target starts the workflow on the new task', async () => {
    const [w] =
      await sql`INSERT INTO workflows(name,project_id,enabled) VALUES(${'W ' + randomUUID()},${projectId},true) RETURNING id`;
    await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition)
      VALUES(${w.id},0,'Do','role',${role},'Do {{task.title}}',${sql.json({ on_complete: { end: true } })})`;
    const title = 'Flow ' + randomUUID();
    const reply = await plans.proposePlan(await ceoRun(), { tasks: [{ title, workflowId: w.id }] });
    await plans.confirmPlan(reply.planId, {});
    const [task] = await titled(title);
    const [inst] = await sql`SELECT status FROM workflow_instances WHERE task_id=${task.id}`;
    expect(inst.status).toBe('running');
    const result = await plans.undoPlan(reply.planId);
    expect(result.cancelled).toBe(1);
    expect(
      (await sql`SELECT status FROM workflow_instances WHERE task_id=${task.id}`)[0].status,
    ).toBe('cancelled');
  });

  it('restores the previous schema with the 0025 down file', async () => {
    await sql`DELETE FROM workflow_instances WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
    const migrations = await import('../apps/api/src/migrate');
    await migrations.rollback(24);
    expect((await sql`SELECT to_regclass('ceo_plans') AS t`)[0].t).toBeNull();
    await migrations.migrate();
    expect((await sql`SELECT to_regclass('ceo_plans') AS t`)[0].t).toBe('ceo_plans');
  });
});
