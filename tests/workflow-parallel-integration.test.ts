import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Parallel workflow steps on PostgreSQL (#139)', () => {
  let sql: any, workflows: any, service: any, routes: any;
  let projectId: string, sourceId: string, role: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const checks = {
    on_outcome: { success: { step: 'Review' }, failed: { back: 'Develop' } },
  };
  const branches = () => [
    {
      name: 'QA',
      targetKind: 'role',
      target: role,
      promptTemplate: 'Test {{task.title}}: {{handoff}}',
    },
    { name: 'Security', targetKind: 'role', target: role, promptTemplate: 'Audit: {{handoff}}' },
  ];
  /** Develop → Checks [QA ‖ Security] → Review, started on a new task. */
  const start = async (
    opts: { transition?: object; approvalBefore?: boolean; unattended?: boolean } = {},
  ) => {
    const [w] =
      await sql`INSERT INTO workflows(name,project_id,enabled,unattended) VALUES(${'Par ' + randomUUID()},${projectId},true,${opts.unattended ?? false}) RETURNING id`;
    const add = (i: number, name: string, kind: string, transition: object, extra: object = {}) =>
      sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition,approval_before,branches)
        VALUES(${w.id},${i},${name},${kind},${kind === 'parallel' ? 'parallel' : role},
          ${kind === 'parallel' ? '' : 'Do ' + name + ': {{handoff}}'},${sql.json(transition)},
          ${(extra as any).approvalBefore ?? false},${kind === 'parallel' ? sql.json(branches()) : null})`;
    await add(0, 'Develop', 'role', { on_complete: { step: 'Checks' } });
    await add(1, 'Checks', 'parallel', opts.transition ?? checks, {
      approvalBefore: opts.approvalBefore,
    });
    await add(2, 'Review', 'role', { on_complete: { end: true } });
    const [t] =
      await sql`INSERT INTO tasks(title,description,source_id) VALUES('Fix login','500',${sourceId}) RETURNING id`;
    const inst = await workflows.startInstance(w.id, t.id);
    return { workflowId: w.id as string, taskId: t.id as string, instanceId: inst.id as string };
  };
  const event = (runId: string, type: string, data: object, sequence: number) =>
    service.ingest({
      id: randomUUID(),
      runId,
      sourceId: `test:${runId}`,
      sequence,
      type,
      data,
      at: new Date().toISOString(),
    });
  const finish = async (runId: string, status: string, text = 'Done.', reason?: string) => {
    await event(runId, 'status', { status: 'running' }, 1);
    await event(runId, 'message', { text }, 2);
    await event(runId, 'status', { status, worktree: '/wt/par', ...(reason ? { reason } : {}) }, 3);
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
  };
  const instance = async (id: string) =>
    (await sql`SELECT * FROM workflow_instances WHERE id=${id}`)[0];
  const runsOf = (taskId: string) =>
    sql`SELECT r.*, s.name AS step FROM runs r LEFT JOIN workflow_steps s ON s.id::text = r.input->>'stepId'
      WHERE r.task_id=${taskId} ORDER BY r.created_at, r.input->>'branch'`;
  const open = async (taskId: string) =>
    (await runsOf(taskId)).filter((r: any) => ['queued', 'running'].includes(r.status));
  const byBranch = async (taskId: string, branch: string) =>
    (await open(taskId)).find((r: any) => r.input.branch === branch);
  const inbox = (runId: string) =>
    sql`SELECT * FROM approvals WHERE run_id=${runId} AND decision IS NULL`;
  /** Develop finishes; the parallel step starts. */
  const toChecks = async (taskId: string) => {
    await finish((await open(taskId))[0].id, 'completed', 'Built the fix.');
    await workflows.workflowTick();
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    workflows = await import('../apps/api/src/workflows');
    service = await import('../apps/api/src/service');
    routes = await import('../apps/api/src/workflow-routes');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'parallel',${'/test/' + projectId})`;
    sourceId = (
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Par src ' + randomUUID()},'fake','infinity') RETURNING id`
    )[0].id;
    role = 'Par ' + randomUUID().slice(0, 6);
    for (const name of ['Ada', 'Quinn', 'Sam'])
      await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs) VALUES(${name + ' ' + randomUUID().slice(0, 4)},${role},'claude',${sql.json(permissions)},8)`;
  });
  afterAll(async () => {
    // Parallel steps and branch hand-offs block the 0077 down file in later migration round trips.
    const mine = sql`SELECT id FROM workflow_instances WHERE workflow_id IN
      (SELECT id FROM workflows WHERE project_id=${projectId})`;
    await sql`DELETE FROM workflow_branch_runs WHERE instance_id IN (${mine})`;
    await sql`DELETE FROM handoffs WHERE instance_id IN (${mine})`;
    await sql`UPDATE workflow_instances SET current_step_id=NULL WHERE id IN (${mine})`;
    await sql`DELETE FROM workflow_steps WHERE target_kind='parallel'
      AND workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('runs both branches together, read-only, and hands both reports to the next step', async () => {
    const { taskId, instanceId } = await start();
    await toChecks(taskId);
    const group = await open(taskId);
    expect(group.map((r: any) => [r.step, r.input.branch])).toEqual([
      ['Checks', 'QA'],
      ['Checks', 'Security'],
    ]);
    for (const r of group) {
      expect(r.input).toMatchObject({ readOnly: true, worktree: '/wt/par' });
      expect(r.input.permissions.write).toBe('deny');
      expect(r.input.disallowedTools).toEqual(expect.arrayContaining(['Edit', 'Write']));
      expect(r.prompt).toContain('Built the fix.');
    }
    const handoffs = await sql`SELECT parallel_branch FROM handoffs WHERE instance_id=${instanceId}
      AND to_step_id IS NOT NULL ORDER BY created_at, parallel_branch`;
    expect(handoffs.map((h: any) => h.parallel_branch)).toEqual([null, 'QA', 'Security']);
    // One branch ending does not move the workflow on.
    await finish(group[0].id, 'completed', 'All green.\nSTATUS: success');
    await workflows.workflowTick();
    expect(await open(taskId)).toHaveLength(1);
    await finish(group[1].id, 'completed', 'No findings.\nSTATUS: success');
    await workflows.workflowTick();
    const [review] = await open(taskId);
    expect(review.step).toBe('Review');
    expect(review.input.readOnly).toBeUndefined();
    expect(review.prompt).toContain('### QA');
    expect(review.prompt).toContain('All green.');
    expect(review.prompt).toContain('### Security');
    expect(review.prompt).toContain('No findings.');
    // Idempotent under another tick.
    await workflows.workflowTick();
    expect(await open(taskId)).toHaveLength(1);
    expect(await instance(instanceId)).toMatchObject({ status: 'running', depth: 2 });
  });

  it('a failed branch takes the failed route; the next visit runs every branch again', async () => {
    const { taskId, instanceId } = await start();
    await toChecks(taskId);
    await finish((await byBranch(taskId, 'QA')).id, 'completed', 'Fine.\nSTATUS: success');
    await finish((await byBranch(taskId, 'Security')).id, 'completed', 'XSS.\nSTATUS: failed');
    await workflows.workflowTick();
    const [develop] = await open(taskId);
    expect(develop.step).toBe('Develop');
    expect(develop.prompt).toContain('XSS.');
    expect((await instance(instanceId)).loops).toEqual({ Develop: 1 });
    await toChecks(taskId);
    expect((await open(taskId)).map((r: any) => r.input.branch)).toEqual(['QA', 'Security']);
  });

  it('escalates a blocked branch with its questions, and Continue runs only that branch', async () => {
    const { taskId, instanceId } = await start();
    await toChecks(taskId);
    const qa = await byBranch(taskId, 'QA');
    const security = await byBranch(taskId, 'Security');
    await finish(qa.id, 'completed', 'Fine.\nSTATUS: success');
    await finish(
      security.id,
      'completed',
      'Need access.\n\nQuestions:\n- Which tenant?\n\nSTATUS: blocked',
    );
    await workflows.workflowTick();
    expect(await instance(instanceId)).toMatchObject({
      status: 'escalated',
      reason: 'agent_blocked',
      current_run_id: security.id,
    });
    expect((await instance(instanceId)).error).toContain('Security: Which tenant?');
    const flow = await workflows.workflowToContinue(security.id);
    expect(flow).toMatchObject({ instanceId });
    const [next] = await sql`INSERT INTO runs(project_id,task_id,provider,prompt,input,agent_id)
      VALUES(${projectId},${taskId},'claude','Tenant A',${sql.json(security.input)},${security.agent_id}) RETURNING id`;
    expect(await workflows.continueInWorkflow(security.id, next.id, flow)).toBe(true);
    await finish(next.id, 'completed', 'Clean.\nSTATUS: success');
    await workflows.workflowTick();
    const [review] = await open(taskId);
    expect(review.step).toBe('Review');
    expect(review.prompt).toContain('Clean.');
    expect(review.prompt).toContain('Fine.');
  });

  it('waits on a crashed branch until both ended; Try again runs only the crashed one', async () => {
    const { taskId, instanceId } = await start();
    await toChecks(taskId);
    const qa = await byBranch(taskId, 'QA');
    const security = await byBranch(taskId, 'Security');
    await finish(qa.id, 'failed', 'Crashed');
    await workflows.workflowTick();
    // Wait for all (D3): Security still runs.
    expect(await instance(instanceId)).toMatchObject({ status: 'running' });
    await finish(security.id, 'completed', 'OK.\nSTATUS: success');
    await workflows.workflowTick();
    expect(await instance(instanceId)).toMatchObject({
      status: 'waiting',
      reason: 'step_failed',
      current_run_id: qa.id,
    });
    const [card] = await inbox(qa.id);
    await service.resolveApproval(card.id, 'allow');
    const retried = await open(taskId);
    expect(retried.map((r: any) => r.input.branch)).toEqual(['QA']);
    expect(retried[0].prompt).toContain('An earlier attempt at this branch did not finish');
    await finish(retried[0].id, 'completed', 'Passed now.\nSTATUS: success');
    await workflows.workflowTick();
    const [review] = await open(taskId);
    expect(review.step).toBe('Review');
    expect(review.prompt).toContain('Passed now.');
    expect(review.prompt).toContain('OK.');
  });

  it('asks once for the whole group (D4); allow releases every branch run', async () => {
    const { taskId } = await start({ approvalBefore: true });
    await toChecks(taskId);
    const group = await open(taskId);
    expect(group.map((r: any) => r.reason)).toEqual(['confirm', 'confirm']);
    const cards = (await Promise.all(group.map((r: any) => inbox(r.id)))).flat();
    expect(cards).toHaveLength(1);
    await service.resolveApproval(cards[0].id, 'allow');
    expect((await open(taskId)).map((r: any) => r.reason)).toEqual([null, null]);
  });

  it('cancel stops every open branch run', async () => {
    const { workflowId, taskId, instanceId } = await start();
    await toChecks(taskId);
    const runs = await workflows.cancelInstance(workflowId, instanceId);
    expect(runs).toHaveLength(2);
    expect(await instance(instanceId)).toMatchObject({ status: 'cancelled' });
    for (const id of runs) await service.cancelRun(id);
    expect(await open(taskId)).toHaveLength(0);
  });

  it('saves and reads branches through the workflow API', async () => {
    const w = await routes.createWorkflow({
      name: 'Par api ' + randomUUID(),
      projectId,
      steps: [
        {
          name: 'Checks',
          targetKind: 'parallel',
          target: 'parallel',
          promptTemplate: '',
          branches: branches(),
          transition: { on_complete: { end: true } },
        },
      ],
    });
    expect(w.steps[0].branches.map((b: any) => b.name)).toEqual(['QA', 'Security']);
    await expect(
      routes.createWorkflow({
        name: 'Par bad ' + randomUUID(),
        projectId,
        steps: [
          {
            name: 'Checks',
            targetKind: 'parallel',
            target: 'parallel',
            promptTemplate: '',
            branches: branches().slice(0, 1),
            transition: { on_complete: { end: true } },
          },
        ],
      }),
    ).rejects.toThrow(/at least 2 branches/);
  });
});
