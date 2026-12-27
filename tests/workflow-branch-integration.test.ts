import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Workflow branch steps on PostgreSQL (#27)', () => {
  let sql: any, workflows: any, service: any;
  let projectId: string, sourceId: string, role: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  type Row = [name: string, kind: 'role' | 'branch', transition: object];
  const triage = (no: object = { step: 'Develop' }): Row[] => [
    ['Triage', 'branch', { on_label: { label: 'Needs-Scoping', yes: { step: 'Scope' }, no } }],
    ['Scope', 'role', { on_complete: { step: 'Develop' } }],
    ['Develop', 'role', { on_complete: { end: true } }],
  ];
  const start = async (labels: string[], flow: Row[] = triage(), maxDepth: number | null = 8) => {
    const [w] =
      await sql`INSERT INTO workflows(name,project_id,enabled,max_depth) VALUES(${'Branch ' + randomUUID()},${projectId},true,${maxDepth}) RETURNING id`;
    for (const [i, [name, kind, transition]] of flow.entries())
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES(${w.id},${i},${name},${kind},${kind === 'branch' ? 'branch' : role},${kind === 'branch' ? '' : 'Do ' + name},${sql.json(transition)})`;
    const [t] =
      await sql`INSERT INTO tasks(title,description,source_id,labels) VALUES('Fix login','500',${sourceId},${labels}) RETURNING id`;
    const inst = await workflows.startInstance(w.id, t.id);
    return { taskId: t.id as string, instanceId: inst.id as string };
  };
  const runsOf = (taskId: string) =>
    sql`SELECT r.*, s.name AS step FROM runs r LEFT JOIN workflow_steps s ON s.id::text = r.input->>'stepId'
      WHERE r.task_id=${taskId} ORDER BY r.created_at`;
  const instance = async (id: string) =>
    (await sql`SELECT * FROM workflow_instances WHERE id=${id}`)[0];
  const finish = async (runId: string) => {
    for (const [sequence, type, data] of [
      [1, 'status', { status: 'running' }],
      [2, 'message', { text: 'Done.' }],
      [3, 'status', { status: 'completed', worktree: '/wt/branch' }],
    ] as const)
      await service.ingest({
        id: randomUUID(),
        runId,
        sourceId: `test:${runId}`,
        sequence,
        type,
        data,
        at: new Date().toISOString(),
      });
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    workflows = await import('../apps/api/src/workflows');
    service = await import('../apps/api/src/service');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'branch',${'/test/' + projectId})`;
    sourceId = (
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Branch src ' + randomUUID()},'fake','infinity') RETURNING id`
    )[0].id;
    role = 'Br ' + randomUUID().slice(0, 6);
    await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs) VALUES(${'Ada ' + randomUUID().slice(0, 4)},${role},'claude',${sql.json(permissions)},8)`;
  });
  afterAll(async () => {
    await sql`UPDATE workflows SET enabled=false WHERE project_id=${projectId}`;
    // A branch step blocks the 0058 down file, so a later file's migration round trip would fail.
    const branch = sql`SELECT id FROM workflow_steps WHERE target_kind='branch'
      AND workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
    await sql`DELETE FROM handoffs WHERE to_step_id IN (${branch})`;
    await sql`UPDATE workflow_instances SET current_step_id=NULL WHERE current_step_id IN (${branch})`;
    await sql`DELETE FROM workflow_steps WHERE id IN (${branch})`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('sends a labelled task to Scope and records the label check, without a run for the branch', async () => {
    const { taskId, instanceId } = await start(['needs-scoping', 'ui']);
    const [scope, ...more] = await runsOf(taskId);
    expect(more).toHaveLength(0);
    expect(scope).toMatchObject({ step: 'Scope', status: 'queued' });
    expect(await instance(instanceId)).toMatchObject({ status: 'running', depth: 1 });
    const [handoff] =
      await sql`SELECT data FROM events WHERE run_id=${scope.id} AND type='handoff'`;
    expect(handoff.data).toMatchObject({
      toStep: 'Scope',
      branch: { step: 'Triage', label: 'Needs-Scoping', matched: true },
    });
    await finish(scope.id);
    await workflows.workflowTick();
    expect((await runsOf(taskId)).map((r: any) => r.step)).toEqual(['Scope', 'Develop']);
  });

  it('sends a task without the label straight to Develop', async () => {
    const { taskId } = await start([]);
    const runs = await runsOf(taskId);
    expect(runs.map((r: any) => r.step)).toEqual(['Develop']);
  });

  it('branches in the middle of a flow and can end the workflow', async () => {
    const flow: Row[] = [
      ['Develop', 'role', { on_complete: { step: 'Check' } }],
      ['Check', 'branch', { on_label: { label: 'qa', yes: { step: 'QA' }, no: { end: true } } }],
      ['QA', 'role', { on_complete: { end: true } }],
    ];
    const { taskId, instanceId } = await start(['bug'], flow);
    const [develop] = await runsOf(taskId);
    await finish(develop.id);
    await workflows.workflowTick();
    expect(await runsOf(taskId)).toHaveLength(1);
    expect(await instance(instanceId)).toMatchObject({ status: 'done' });
    expect((await sql`SELECT status FROM tasks WHERE id=${taskId}`)[0].status).toBe('done');
    // Idempotent: the finished run already has its end hand-off.
    await workflows.workflowTick();
    expect(await instance(instanceId)).toMatchObject({ status: 'done' });
  });

  it('counts the branch toward the hand-off limit', async () => {
    const { instanceId } = await start(['needs-scoping'], triage(), 1);
    // Branch → Scope is depth 1 (allowed); a chain past max depth escalates instead.
    expect(await instance(instanceId)).toMatchObject({ status: 'running', depth: 1 });
    const chain: Row[] = [
      ['A', 'branch', { on_label: { label: 'x', yes: { end: true }, no: { step: 'B' } } }],
      ['B', 'branch', { on_label: { label: 'x', yes: { end: true }, no: { step: 'C' } } }],
      ['C', 'role', { on_complete: { end: true } }],
    ];
    const deep = await start([], chain, 1);
    expect(await instance(deep.instanceId)).toMatchObject({
      status: 'escalated',
      reason: 'max_depth',
    });
  });

  it('works the hand-off limit out from the steps when none is set (#215)', async () => {
    const { taskId, instanceId } = await start(['needs-scoping'], triage(), null);
    await finish((await runsOf(taskId))[0].id);
    await workflows.workflowTick();
    expect(await instance(instanceId)).toMatchObject({ status: 'running', depth: 2 });
  });
});
