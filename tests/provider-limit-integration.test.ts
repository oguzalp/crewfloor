import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Provider usage limits on PostgreSQL (#100)', () => {
  let sql: any, db: any, workflows: any, service: any, limits: any, batches: any;
  let projectId: string, sourceId: string, role: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const flow = [
    ['Develop', { on_complete: { step: 'QA' } }],
    ['QA', { on_verdict: { pass: { end: true }, fail: { back: 'Develop' } } }],
  ];
  const start = async () => {
    const [w] =
      await sql`INSERT INTO workflows(name,project_id,enabled,loop_limit,max_depth) VALUES(${'Lim ' + randomUUID()},${projectId},true,3,8) RETURNING id`;
    for (const [i, [name, transition]] of flow.entries())
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition,approval_before) VALUES(${w.id},${i},${name},'role',${role},${'Do ' + name + '. Before: {{handoff}}'},${sql.json(transition)},false)`;
    const [t] =
      await sql`INSERT INTO tasks(title,description,source_id) VALUES('Demo loader','spec',${sourceId}) RETURNING id`;
    const inst = await workflows.startInstance(w.id, t.id);
    return { workflowId: w.id as string, taskId: t.id as string, instanceId: inst.id as string };
  };
  let seq = 0;
  const event = (runId: string, type: string, data: object) =>
    service.ingest({
      id: randomUUID(),
      runId,
      sourceId: `test:${runId}`,
      sequence: ++seq,
      type,
      data,
      at: new Date().toISOString(),
    });
  const age = (runId: string) =>
    sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
  const runsOf = (taskId: string) =>
    sql`SELECT r.*, s.name AS step FROM runs r LEFT JOIN workflow_steps s ON s.id::text = r.input->>'stepId'
      WHERE r.task_id=${taskId} ORDER BY r.created_at`;
  const lastRun = async (taskId: string) => (await runsOf(taskId)).at(-1);
  const instance = async (id: string) =>
    (await sql`SELECT * FROM workflow_instances WHERE id=${id}`)[0];

  beforeAll(async () => {
    ({ sql, db } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    workflows = await import('../apps/api/src/workflows');
    service = await import('../apps/api/src/service');
    limits = await import('../apps/api/src/provider-limits');
    batches = await import('../apps/api/src/batches');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'limits',${'/test/' + projectId})`;
    sourceId = (
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Lim src ' + randomUUID()},'fake','infinity') RETURNING id`
    )[0].id;
  });
  beforeEach(async () => {
    await sql`UPDATE workflows SET enabled=false WHERE trigger IS NOT NULL`;
    await sql`DELETE FROM provider_limits`;
    role = 'Dev ' + randomUUID().slice(0, 6);
    await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs) VALUES(${'Ada ' + randomUUID().slice(0, 4)},${role},'claude',${sql.json(permissions)},8)`;
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('keeps the latest plan usage per sign-in from rate_limit events', async () => {
    const { taskId } = await start();
    const run = await lastRun(taskId);
    const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
    await event(run.id, 'rate_limit', {
      status: 'allowed_warning',
      window: 'five_hour',
      utilization: 91.5,
      resetsAt,
    });
    const [row] = await sql`SELECT * FROM provider_limits`;
    expect(row).toMatchObject({
      key: 'claude:local',
      provider: 'claude',
      status: 'allowed_warning',
      limit_window: 'five_hour',
      limited_until: null,
    });
    expect(Number(row.utilization)).toBe(91.5);
    expect(row.resets_at.toISOString()).toBe(resetsAt);
  });

  it('holds a step stopped at the limit and runs it again after the reset, without a card', async () => {
    const { taskId, instanceId } = await start();
    const develop = await lastRun(taskId);
    await event(develop.id, 'status', { status: 'running' });
    await event(develop.id, 'message', { text: "You've hit your 5-hour limit" });
    const resetsAt = new Date(Date.now() + 2 * 3_600_000).toISOString();
    await event(develop.id, 'status', {
      status: 'failed',
      error: "You've hit your 5-hour limit · resets 9pm",
      reason: 'provider_limit',
      resetsAt,
      worktree: '/wt/limit',
    });
    const [stopped] = await sql`SELECT reason, limited_until FROM runs WHERE id=${develop.id}`;
    expect(stopped.reason).toBe('provider_limit');
    expect(stopped.limited_until.toISOString()).toBe(resetsAt);
    const [limit] = await sql`SELECT * FROM provider_limits WHERE key='claude:local'`;
    expect(limit.limited_until.toISOString()).toBe(resetsAt);

    // A queued run on the same sign-in waits for the reset.
    const [queued] =
      await sql`INSERT INTO runs(project_id,provider,prompt,input) VALUES(${projectId},'claude','x','{}') RETURNING id`;
    const held = await db.transaction((tx: any) => limits.heldRuns(tx, [queued.id]));
    expect(held.get(queued.id)?.toISOString()).toBe(resetsAt);
    await sql`DELETE FROM runs WHERE id=${queued.id}`;

    await age(develop.id);
    await workflows.workflowTick();
    const waiting = await instance(instanceId);
    expect(waiting).toMatchObject({ status: 'waiting', reason: 'provider_limit', loops: {} });
    expect(waiting.retry_at.toISOString()).toBe(resetsAt);
    expect(
      await sql`SELECT 1 FROM approvals WHERE run_id=${develop.id} AND decision IS NULL`,
    ).toHaveLength(0);
    // Not before the reset.
    await workflows.workflowTick();
    expect(await runsOf(taskId)).toHaveLength(1);

    await sql`UPDATE workflow_instances SET retry_at=now() - interval '1 second' WHERE id=${instanceId}`;
    await workflows.workflowTick();
    const again = await lastRun(taskId);
    expect(again).toMatchObject({ step: 'Develop', status: 'queued' });
    expect(again.input.worktree).toBe('/wt/limit');
    expect(again.prompt).toContain("did not finish (it reached the provider's usage limit)");
    // The stopped run's own answer is not handed to its retry.
    expect(again.prompt).not.toContain("You've hit your 5-hour limit");
    expect(await instance(instanceId)).toMatchObject({ status: 'running', depth: 0, loops: {} });
  });

  it('lets a new batch try a task whose earlier instance was stopped', async () => {
    const { workflowId, taskId, instanceId } = await start();
    await workflows.cancelInstance(workflowId, instanceId);
    await sql`UPDATE runs SET status='cancelled' WHERE task_id=${taskId}`;
    const batch = await batches.createBatch({
      name: 'retry',
      projectId,
      workflowId,
      sourceId,
      filter: {},
      maxParallel: 1,
      rolling: false,
      maxTasks: null,
      start: false,
    });
    const item = batch.items.find((x: any) => x.taskId === taskId);
    expect(item.status).toBe('pending');
    await batches.moveBatch(batch.id, 'cancel');
  });
});
