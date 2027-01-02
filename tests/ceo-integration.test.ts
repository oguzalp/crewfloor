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
  let sql: any, ceo: any, plans: any, context: any;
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
    context = await import('../apps/api/src/ceo-context');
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
    // Named by its key, so tasks other suites left behind cannot push it out of the list.
    const key = 'CTX-' + randomUUID().slice(0, 6);
    await sql`INSERT INTO tasks(title,external_key) VALUES('Fix the login form',${key})`;
    const [secretAgent] =
      await sql`UPDATE agents SET instructions='SECRET-INSTRUCTIONS' WHERE role=${role} RETURNING id`;
    expect(secretAgent).toBeTruthy();
    const { runId } = await ceo.sendMessage({ message: `Ship dark mode after ${key}`, projectId });
    const run = (await sql`SELECT * FROM runs WHERE id=${runId}`)[0];
    expect(run).toMatchObject({ status: 'queued', agent_id: ceoId });
    expect(run.input.ceoMessage).toBe(`Ship dark mode after ${key}`);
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
    // Only the first line of a longer message is the title; the brief keeps every line.
    const text = `${work}\nKeep the links`;
    const { plan, runId } = await ceo.sendMessage({ message: `@${named.name} ${text}`, projectId });
    expect(runId).toBeUndefined();
    expect(plan).toMatchObject({ source: 'direct', status: 'confirmed', run_id: null });
    expect(await titled(work)).toHaveLength(1);
    expect((await sql`SELECT description FROM tasks WHERE title=${work}`)[0].description).toBe(
      text,
    );
    // The agent reads the first line once, not as a title and again in the brief.
    const [run] =
      await sql`SELECT prompt FROM runs WHERE task_id=(SELECT id FROM tasks WHERE title=${work})`;
    expect(run.prompt).toBe(text);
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

  describe('existing tasks (#136)', () => {
    const flow = async (trigger: object | null = null) => {
      const [w] =
        await sql`INSERT INTO workflows(name,project_id,enabled,trigger) VALUES(${'W ' + randomUUID()},${projectId},true,${trigger ? sql.json(trigger) : null}) RETURNING id`;
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition)
        VALUES(${w.id},0,'Do','role',${role},'Do {{task.title}}',${sql.json({ on_complete: { end: true } })})`;
      return w.id as string;
    };
    const task = async (key: string | null = null, status = 'new') =>
      (
        await sql`INSERT INTO tasks(title,description,external_key,status)
          VALUES(${'Synced ' + randomUUID()},'The real brief',${key},${status}) RETURNING id, title`
      )[0];
    const tasksNow = async () => (await sql`SELECT count(*)::int AS n FROM tasks`)[0].n;

    it('the context lists key, status, labels and waits, and the named task first', async () => {
      const key = 'ALP-' + Math.floor(Math.random() * 1e6);
      const named = await task(key, 'in_progress');
      const blocker = await task();
      await sql`UPDATE tasks SET labels=${['backend']}, milestone=2 WHERE id=${named.id}`;
      await sql`INSERT INTO task_dependencies(task_id,depends_on_task_id,depends_on_ref)
        VALUES(${named.id},${blocker.id},${blocker.id})`;
      const text: string = await context.ceoContext(`pick up ${key.toLowerCase()} please`);
      const section = text.split('Tasks named in the message:\n')[1].split('\n\n')[0];
      expect(section).toContain(`${key} "${named.title}" task_id ${named.id}`);
      expect(section).toContain('status in_progress');
      expect(section).toContain('labels backend');
      expect(section).toContain('milestone 2');
      expect(section).toContain(`waits on ${blocker.title}`);
      expect(text).toMatch(/Next task by the rule: /);
      expect(await context.ceoContext('nothing named')).not.toContain('Tasks named in the message');
    });

    it('a step with taskId starts that task: no new task, one workflow instance', async () => {
      await setProject(true);
      const w = await flow();
      const existing = await task('ALP-1');
      const before = await tasksNow();
      const reply = await plans.proposePlan(await ceoRun(), {
        tasks: [{ taskId: existing.id, workflowId: w }],
      });
      expect(reply.status).toBe('created');
      expect(await tasksNow()).toBe(before);
      const insts = await sql`SELECT status FROM workflow_instances WHERE task_id=${existing.id}`;
      expect(insts).toHaveLength(1);
      const [plan] = await sql`SELECT tasks FROM ceo_plans WHERE id=${reply.planId}`;
      expect(plan.tasks[0]).toMatchObject({ title: existing.title, taskKey: 'ALP-1' });
    });

    it('an agent step on an existing task queues one run on it that points to read_task', async () => {
      await setProject(true);
      const existing = await task();
      const before = await tasksNow();
      await plans.proposePlan(await ceoRun(), {
        tasks: [{ taskId: existing.id, agentOrRole: role }],
      });
      expect(await tasksNow()).toBe(before);
      const runs = await sql`SELECT prompt FROM runs WHERE task_id=${existing.id}`;
      expect(runs).toHaveLength(1);
      expect(runs[0].prompt).toContain('read_task');
    });

    it('an agent step on an existing task goes to the workflow whose trigger covers it', async () => {
      await setProject(true);
      const w = await flow({ status: 'in_progress' });
      const existing = await task('ALP-142');
      const reply = await plans.proposePlan(await ceoRun(), {
        tasks: [{ taskId: existing.id, agentOrRole: role }],
      });
      expect(reply.status).toBe('created');
      const insts =
        await sql`SELECT workflow_id FROM workflow_instances WHERE task_id=${existing.id}`;
      expect(insts).toEqual([{ workflow_id: w }]);
      const [plan] = await sql`SELECT tasks FROM ceo_plans WHERE id=${reply.planId}`;
      expect(plan.tasks[0]).toMatchObject({ workflowId: w });
      expect(plan.tasks[0].agentOrRole).toBeUndefined();
      await sql`UPDATE workflows SET enabled=false WHERE id=${w}`;
    });

    it('leaves a task that is already being worked on as it was', async () => {
      await setProject(true);
      const w = await flow();
      const existing = await task();
      await plans.proposePlan(await ceoRun(), { tasks: [{ taskId: existing.id, workflowId: w }] });
      const reply = await plans.proposePlan(await ceoRun(), {
        tasks: [{ taskId: existing.id, workflowId: w }],
      });
      const [plan] = await sql`SELECT created FROM ceo_plans WHERE id=${reply.planId}`;
      expect(plan.created[0]).toMatchObject({ skipped: 'already in an open workflow' });
      expect(await sql`SELECT 1 FROM workflow_instances WHERE task_id=${existing.id}`).toHaveLength(
        1,
      );
      expect(await plans.undoPlan(reply.planId)).toEqual({ cancelled: 0, started: [] });
    });

    it('a done or archived task sends the plan to the confirm card', async () => {
      await setProject(true);
      const gone = await task(null, 'done');
      const reply = await plans.proposePlan(await ceoRun(), {
        tasks: [{ taskId: gone.id, agentOrRole: role }],
      });
      expect(reply.status).toBe('waiting');
      expect(reply.note).toContain('not an open task');
    });

    it('a step with after waits on the earlier step through the workflow', async () => {
      await setProject(true);
      const w = await flow();
      const [a, b] = ['Build ' + randomUUID(), 'QA ' + randomUUID()];
      await plans.proposePlan(await ceoRun(), {
        tasks: [
          { title: a, workflowId: w },
          { title: b, workflowId: w, after: [0] },
        ],
      });
      const [qa] = await titled(b);
      const [build] = await titled(a);
      expect(
        await sql`SELECT depends_on_task_id AS on FROM task_dependencies WHERE task_id=${qa.id}`,
      ).toEqual([{ on: build.id }]);
      const [inst] =
        await sql`SELECT status, reason FROM workflow_instances WHERE task_id=${qa.id}`;
      expect(inst).toMatchObject({ status: 'waiting', reason: 'dependencies' });
    });

    it('a status trigger skips a task that already has a live direct run', async () => {
      const { workflowTick } = await import('../apps/api/src/workflows');
      const status = 'review';
      const w = await flow({ status });
      const direct = await task(null, status);
      await sql`INSERT INTO runs(project_id,task_id,provider,prompt,status,input)
        VALUES(${projectId},${direct.id},'claude','x','running','{}')`;
      const free = await task(null, status);
      await workflowTick();
      expect(await sql`SELECT 1 FROM workflow_instances WHERE task_id=${direct.id}`).toHaveLength(
        0,
      );
      expect(
        await sql`SELECT 1 FROM workflow_instances WHERE workflow_id=${w} AND task_id=${free.id}`,
      ).toHaveLength(1);
      await sql`UPDATE workflows SET enabled=false WHERE id=${w}`;
    });
  });

  it('restores the previous schema with the 0025 down file', async () => {
    await sql`DELETE FROM workflow_instances WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
    const migrations = await import('../apps/api/src/migrate');
    await migrations.rollback(24);
    expect((await sql`SELECT to_regclass('ceo_plans') AS t`)[0].t).toBeNull();
    await migrations.migrate();
    expect((await sql`SELECT to_regclass('ceo_plans') AS t`)[0].t).toBe('ceo_plans');
  });

  describe('goal runs (#156)', () => {
    let goals: any, batches: any, ceoGoals: any;

    beforeAll(async () => {
      goals = await import('../apps/api/src/goals');
      batches = await import('../apps/api/src/batches');
      ceoGoals = await import('../apps/api/src/ceo-goals');
    });
    const workflow = async (project = projectId) => {
      const [w] =
        await sql`INSERT INTO workflows(name,project_id,enabled) VALUES(${'Goal wf ' + randomUUID()},${project},true) RETURNING id`;
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition)
        VALUES(${w.id},0,'Develop','role',${role},'Do it',${sql.json({ on_complete: { end: true } })})`;
      return w.id as string;
    };
    /** A goal with `n` tasks in a project of its own, so its workflows are only the test's. */
    const setup = async (n = 2) => {
      const project = randomUUID();
      await sql`INSERT INTO projects(id,name,path,auto_confirm_plans) VALUES(${project},${'g ' + project},${'/test/' + project},true)`;
      const goal = await goals.createGoal({ title: 'Goal ' + randomUUID(), projectId: project });
      for (let i = 0; i < n; i++)
        await sql`INSERT INTO tasks(title,goal_id) VALUES(${`G${i}`},${goal.id})`;
      return { project, goalId: goal.id as string, title: goal.title as string };
    };
    const batchesOf = (goalId: string) =>
      sql`SELECT * FROM batches WHERE filter->>'goalId'=${goalId}`;
    const planRow = async (id: string) => (await sql`SELECT * FROM ceo_plans WHERE id=${id}`)[0];

    it('the context names active goals with progress, not finished ones', async () => {
      const { goalId, title } = await setup();
      await sql`UPDATE tasks SET status='done' WHERE goal_id=${goalId} AND title='G0'`;
      expect(await context.ceoContext()).toContain(`"${title}" goal_id ${goalId}`);
      expect(await context.ceoContext()).toMatch(
        new RegExp(`${goalId}, project .*, 1/2 tasks done`),
      );
      await goals.updateGoal(goalId, { status: 'done' });
      expect(await context.ceoContext()).not.toContain(goalId);
    });

    it('always waits, in the goal’s project with its only workflow; confirming twice starts one batch', async () => {
      const { project, goalId } = await setup();
      const wf = await workflow(project);
      const before = (await sql`SELECT count(*)::int AS n FROM tasks`)[0].n;
      const reply = await plans.proposePlan(await ceoRun('Finish it'), { goal: { goalId } });
      expect(reply.status).toBe('waiting');
      expect(await planRow(reply.planId)).toMatchObject({
        project_id: project,
        auto: false,
        tasks: [],
        goal: { goalId, workflowId: wf, maxParallel: 2 },
      });
      expect(await batchesOf(goalId)).toHaveLength(0);

      await plans.confirmPlan(reply.planId, { goal: { workflowId: wf, maxParallel: 1 } });
      await plans.confirmPlan(reply.planId, {});
      const rows = await batchesOf(goalId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'running', max_parallel: 1, project_id: project });
      expect((await planRow(reply.planId)).batch_id).toBe(rows[0].id);
      expect((await batches.getBatch(rows[0].id)).counts).toMatchObject({ running: 1, pending: 1 });
      expect((await sql`SELECT count(*)::int AS n FROM tasks`)[0].n).toBe(before);

      expect(await plans.undoPlan(reply.planId)).toMatchObject({ cancelled: 1 });
      expect((await batchesOf(goalId))[0].status).toBe('cancelled');
      const live = await sql`SELECT 1 FROM workflow_instances i JOIN tasks t ON t.id=i.task_id
        WHERE t.goal_id=${goalId} AND i.status IN ('running','waiting')`;
      expect(live).toHaveLength(1);
    });

    it('asks for a workflow when several could run it, and takes the one chosen on the card', async () => {
      const { project, goalId } = await setup();
      const [first, second] = [await workflow(project), await workflow(project)];
      const elsewhere = await workflow();
      const reply = await plans.proposePlan(await ceoRun(), {
        goal: { goalId, workflowId: elsewhere },
      });
      expect((await planRow(reply.planId)).goal.workflowId).toBeNull();
      await expect(plans.confirmPlan(reply.planId, {})).rejects.toThrow('Choose a workflow');
      await sql`UPDATE tasks SET status='done' WHERE goal_id=${goalId} AND title='G0'`;
      expect(await ceoGoals.previewGoalPlan(reply.planId, first)).toMatchObject({
        tasks: [{ title: 'G1' }],
        skipped: [{ title: 'G0', reason: 'done' }],
      });
      await plans.confirmPlan(reply.planId, { goal: { workflowId: second } });
      expect((await batchesOf(goalId))[0]).toMatchObject({ workflow_id: second });
    });

    it('a goal that can no longer run is refused with the reason and starts nothing', async () => {
      const { project, goalId } = await setup();
      const wf = await workflow(project);
      const reply = await plans.proposePlan(await ceoRun(), { goal: { goalId } });
      await goals.updateGoal(goalId, { status: 'dropped' });
      await expect(plans.confirmPlan(reply.planId, {})).rejects.toThrow('Only an active goal');
      await goals.updateGoal(goalId, { status: 'active' });
      await sql`UPDATE tasks SET status='done' WHERE goal_id=${goalId}`;
      await expect(ceoGoals.previewGoalPlan(reply.planId, wf)).rejects.toThrow(
        'No task of this goal can run',
      );
      await expect(plans.confirmPlan(reply.planId, {})).rejects.toThrow('No task of this goal');
      expect(await planRow(reply.planId)).toMatchObject({ status: 'proposed', batch_id: null });
      expect(await batchesOf(goalId)).toHaveLength(0);
    });

    it('refuses tasks and a goal together, neither, and an unknown goal', async () => {
      const { goalId } = await setup(0);
      const run = await ceoRun();
      const tasks = [{ title: 'x', agentOrRole: role }];
      await expect(plans.proposePlan(run, { tasks, goal: { goalId } })).rejects.toThrow(
        'only one of them',
      );
      await expect(plans.proposePlan(run, {})).rejects.toThrow('only one of them');
      await expect(plans.proposePlan(run, { goal: { goalId: randomUUID() } })).rejects.toThrow(
        'Goal not found',
      );
    });
  });
});
