import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { UNATTENDED_NOTE } from '../packages/shared/src/index';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Workflows core on PostgreSQL (#46b)', () => {
  let sql: any, workflows: any, migrations: any, server: any, base: string;
  let projectId: string, sourceId: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const agent = async (role: string, name = 'W ' + randomUUID().slice(0, 8)) =>
    (
      await sql`INSERT INTO agents(name,role,runtime,permissions) VALUES(${name},${role},'claude',${sql.json(permissions)}) RETURNING id`
    )[0].id as string;
  // Tasks live in their own source so a trigger never picks up other tests' tasks.
  const task = async (status = 'review') =>
    (
      await sql`INSERT INTO tasks(title,description,status,source_id) VALUES('Fix login','Users see a 500',${status},${sourceId}) RETURNING id`
    )[0].id as string;
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const definition = (target: string, extra: Record<string, unknown> = {}) => ({
    name: 'Flow ' + randomUUID().slice(0, 8),
    projectId,
    trigger: { status: 'review', sourceId },
    steps: [
      {
        name: 'Develop',
        targetKind: 'role',
        target,
        promptTemplate: 'Work on {{task.title}}: {{task.description}}',
        transition: { on_complete: { step: 'QA' } },
      },
      {
        name: 'QA',
        targetKind: 'role',
        target,
        promptTemplate: 'Check it',
        transition: { on_verdict: { pass: { end: true }, fail: { back: 'Develop' } } },
      },
    ],
    ...extra,
  });
  const create = async (body: object, enable = true) => {
    const res = await api('POST', '/workflows', body);
    expect(res.status).toBe(201);
    if (enable) await api('POST', `/workflows/${res.body.id}/enable`);
    return res.body;
  };
  const instances = (workflowId: string) =>
    sql`SELECT * FROM workflow_instances WHERE workflow_id=${workflowId} ORDER BY created_at`;
  const runsOf = (taskId: string) =>
    sql`SELECT id, agent_id, status, prompt, input FROM runs WHERE task_id=${taskId} ORDER BY created_at`;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    migrations = await import('../apps/api/src/migrate');
    await migrations.migrate();
    workflows = await import('../apps/api/src/workflows');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'workflows',${'/test/' + projectId})`;
    sourceId = (
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Flow src ' + randomUUID()},'fake','infinity') RETURNING id`
    )[0].id;
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', (await import('../apps/api/src/workflow-routes')).workflowRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  beforeEach(async () => {
    await sql`UPDATE workflows SET enabled=false`;
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
    // Each test's triggers see only the tasks it files.
    await sql`UPDATE tasks SET status='done' WHERE source_id=${sourceId}`;
  });
  afterAll(async () => {
    server?.close();
    await sql`UPDATE workflows SET enabled=false`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('restores the previous schema with the 0020 down file', async () => {
    await migrations.rollback(19);
    const [gone] = await sql`SELECT to_regclass('workflows') AS t, to_regclass('handoffs') AS h`;
    expect(gone).toEqual({ t: null, h: null });
    await migrations.migrate();
    const [back] = await sql`SELECT to_regclass('workflow_instances') AS t`;
    expect(back.t).toBe('workflow_instances');
  });

  it('saves, lists, replaces and validates workflows through the API', async () => {
    const role = 'Dev ' + randomUUID().slice(0, 6);
    const created = await create(definition(role), false);
    expect(created.steps.map((s: any) => [s.position, s.name])).toEqual([
      [0, 'Develop'],
      [1, 'QA'],
    ]);
    const developId = created.steps[0].id;
    const reordered = definition(role, { name: created.name });
    reordered.steps.reverse();
    // QA now comes first, so its `back` to Develop points forward and is refused (#48).
    expect((await api('PUT', `/workflows/${created.id}`, reordered)).status).toBe(400);
    reordered.steps[0].transition = {
      on_verdict: { pass: { end: true }, fail: { step: 'Develop' } },
    };
    const put = await api('PUT', `/workflows/${created.id}`, reordered);
    expect(put.status).toBe(200);
    expect(put.body.steps.map((s: any) => s.name)).toEqual(['QA', 'Develop']);
    expect(put.body.steps[1].id).toBe(developId);
    // An edit keeps the step id and changes every field, not only position and transition.
    const edited = structuredClone(reordered);
    edited.steps[1] = {
      ...edited.steps[1],
      promptTemplate: 'Edited {{task.title}}',
      approvalBefore: true,
    } as any;
    const again = await api('PUT', `/workflows/${created.id}`, edited);
    expect(again.status).toBe(200);
    expect(again.body.steps[1]).toMatchObject({
      id: developId,
      promptTemplate: 'Edited {{task.title}}',
      approvalBefore: true,
    });
    expect((await api('GET', '/workflows')).body.some((w: any) => w.id === created.id)).toBe(true);

    const missingStep = definition(role);
    missingStep.steps[0].transition = { on_complete: { step: 'Nope' } };
    expect((await api('POST', '/workflows', missingStep)).status).toBe(400);
    const approval = definition(role);
    (approval.steps[0] as any).approvalBefore = true;
    expect((await api('POST', '/workflows', approval)).status).toBe(201);
    const fixed = definition(role);
    fixed.steps[0] = { ...fixed.steps[0], targetKind: 'agent', target: randomUUID() };
    expect((await api('POST', '/workflows', fixed)).body.error).toMatch(/agent not found/);
    expect(
      (await api('POST', '/workflows', { ...definition(role), name: created.name })).status,
    ).toBe(409);
    expect((await api('DELETE', `/workflows/${created.id}`)).status).toBe(200);
    expect((await api('GET', `/workflows/${created.id}`)).status).toBe(404);
  });

  it('renames a step with history by its id and stores canvas positions (#133)', async () => {
    const role = 'Dev ' + randomUUID().slice(0, 6);
    const created = await create(definition(role), false);
    const [develop, qa] = created.steps;
    // An ended instance that went through Develop: the step has history.
    await sql`INSERT INTO workflow_instances(workflow_id,task_id,current_step_id,status)
      VALUES(${created.id},${await task('done')},${develop.id},'done')`;
    const renamed = definition(role, { name: created.name });
    renamed.steps[0].name = 'Build';
    renamed.steps[1].transition = {
      on_verdict: { pass: { end: true }, fail: { back: 'Build' } },
    };
    // Without ids a rename is a delete, which history refuses.
    expect((await api('PUT', `/workflows/${created.id}`, renamed)).status).toBe(409);
    const withIds = structuredClone(renamed);
    Object.assign(withIds.steps[0], { id: develop.id, canvas: { x: 12.5, y: -40 } });
    Object.assign(withIds.steps[1], { id: qa.id });
    const put = await api('PUT', `/workflows/${created.id}`, withIds);
    expect(put.status).toBe(200);
    expect(put.body.steps.map((s: any) => [s.id, s.name, s.canvas])).toEqual([
      [develop.id, 'Build', { x: 12.5, y: -40 }],
      [qa.id, 'QA', null],
    ]);
    // Swapped names by id trip no unique constraint; a null canvas clears the position.
    const swapped = structuredClone(withIds);
    swapped.steps[0] = { ...swapped.steps[0], name: 'QA', canvas: null } as any;
    swapped.steps[1] = { ...swapped.steps[1], name: 'Build' } as any;
    swapped.steps[0].transition = { on_complete: { step: 'Build' } };
    swapped.steps[1].transition = { on_verdict: { pass: { end: true }, fail: { back: 'QA' } } };
    const again = await api('PUT', `/workflows/${created.id}`, swapped);
    expect(again.status).toBe(200);
    expect(again.body.steps.map((s: any) => [s.id, s.name, s.canvas])).toEqual([
      [develop.id, 'QA', null],
      [qa.id, 'Build', null],
    ]);
    // An id from another workflow is refused, and dropping the step with history still is.
    const foreign = structuredClone(swapped);
    (foreign.steps[1] as any).id = randomUUID();
    expect((await api('PUT', `/workflows/${created.id}`, foreign)).body.error).toMatch(
      /unknown step id/,
    );
    const dropped = structuredClone(swapped);
    dropped.steps = [{ ...dropped.steps[1], transition: { on_complete: { end: true } } }] as any;
    expect((await api('PUT', `/workflows/${created.id}`, dropped)).status).toBe(409);
  });

  it('enables with the matching count and the trigger starts one instance and one run per task', async () => {
    const role = 'Dev ' + randomUUID().slice(0, 6);
    const ada = await agent(role, 'Ada ' + randomUUID().slice(0, 4));
    const tasks = [await task(), await task()];
    await task('new');
    const workflow = await create(definition(role), false);
    expect((await api('POST', `/workflows/${workflow.id}/enable`)).body).toEqual({
      ok: true,
      matching: 2,
    });
    await workflows.workflowTick();
    await workflows.workflowTick();
    const all = await instances(workflow.id);
    expect(all.map((x: any) => x.task_id).sort()).toEqual([...tasks].sort());
    const rows = [all.find((x: any) => x.task_id === tasks[0])];
    // One agent with cap 1: both instances still get a queued run; dispatch() enforces the cap.
    const [run] = await runsOf(tasks[0]);
    expect(await runsOf(tasks[0])).toHaveLength(1);
    expect(run).toMatchObject({ agent_id: ada, status: 'queued' });
    // Not unattended (the default): the prompt is the template, and questions reach the inbox.
    expect(run.prompt).toBe('Work on Fix login: Users see a 500');
    expect(run.prompt).not.toContain(UNATTENDED_NOTE);
    expect(run.input.unattended).toBeUndefined();
    expect(run.input).toMatchObject({
      workflowInstanceId: rows[0].id,
      stepId: workflow.steps[0].id,
    });
    expect(run.input.worktree).toBeUndefined();
    expect(rows[0]).toMatchObject({ status: 'running', current_run_id: run.id, depth: 0 });

    const [handoff] = await sql`SELECT * FROM handoffs WHERE instance_id=${rows[0].id}`;
    expect(handoff).toMatchObject({ from_run_id: null, to_run_id: run.id, reason: 'start' });
    const [event] = await sql`SELECT * FROM events WHERE source_id=${'handoff:' + handoff.id}`;
    expect(event).toMatchObject({ type: 'handoff', run_id: run.id, sequence: 0 });
    expect(event.data).toMatchObject({
      instanceId: rows[0].id,
      workflowId: workflow.id,
      taskId: tasks[0],
      fromStep: null,
      toStep: 'Develop',
      toAgentId: ada,
      pick: 'idle',
      reason: 'start',
    });
    const listed = await api('GET', `/workflows/${workflow.id}/instances`);
    expect(listed.body[0].handoffs).toHaveLength(1);

    expect((await api('POST', `/workflows/${workflow.id}/enable`)).body.matching).toBe(0);
    expect((await api('PUT', `/workflows/${workflow.id}`, definition(role))).status).toBe(409);
    expect((await api('DELETE', `/workflows/${workflow.id}`)).body.error).toMatch(/running/);
    expect((await api('POST', `/workflows/${workflow.id}/archive`)).status).toBe(409);
    await sql`UPDATE workflow_instances SET status='done' WHERE workflow_id=${workflow.id}`;
    expect((await api('DELETE', `/workflows/${workflow.id}`)).body.error).toMatch(/archive it/);

    // #285: archive turns it off and keeps the history; enabling waits for a restore.
    expect((await api('POST', `/workflows/${workflow.id}/archive`)).status).toBe(200);
    const archived = (await api('GET', `/workflows/${workflow.id}`)).body;
    expect(archived).toMatchObject({ enabled: false });
    expect(archived.archivedAt).toBeTruthy();
    expect((await api('POST', `/workflows/${workflow.id}/enable`)).status).toBe(409);
    const enabledDef = { ...definition(role), enabled: true };
    expect((await api('PUT', `/workflows/${workflow.id}`, enabledDef)).status).toBe(409);
    expect((await api('GET', `/workflows/${workflow.id}/instances`)).body.length).toBeGreaterThan(
      0,
    );
    expect((await api('POST', `/workflows/${workflow.id}/unarchive`)).status).toBe(200);
    expect((await api('GET', `/workflows/${workflow.id}`)).body).toMatchObject({
      archivedAt: null,
      enabled: false,
    });
    expect((await api('POST', `/workflows/${workflow.id}/enable`)).status).toBe(200);
  });

  it('picks the idle agent of the role and skips paused agents', async () => {
    const role = 'Dev ' + randomUUID().slice(0, 6);
    const [busy, idle, paused] = [await agent(role), await agent(role), await agent(role)];
    await sql`INSERT INTO runs(project_id,provider,prompt,input,agent_id,status) VALUES(${projectId},'claude','other',${sql.json({ projectId })},${busy},'running')`;
    await sql`INSERT INTO settings(key,value) VALUES('killSwitch',${sql.json({ agents: [paused] })})`;
    const workflow = await create(definition(role, { trigger: null }));
    const taskId = await task('new');
    const started = await api('POST', `/workflows/${workflow.id}/instances`, { taskId });
    expect(started.status).toBe(201);
    expect(started.body.status).toBe('running');
    expect((await runsOf(taskId))[0].agent_id).toBe(idle);
    const again = await api('POST', `/workflows/${workflow.id}/instances`, { taskId });
    expect(again.status).toBe(409);
    await sql`UPDATE runs SET status='completed' WHERE agent_id=${busy}`;
  });

  it('waits for an agent of the role and starts once one is hired', async () => {
    const role = 'Nobody ' + randomUUID().slice(0, 6);
    const workflow = await create(definition(role));
    const taskId = await task();
    await workflows.workflowTick();
    expect((await instances(workflow.id))[0]).toMatchObject({
      status: 'waiting',
      reason: 'no_agent',
    });
    await agent(role);
    await workflows.workflowTick();
    expect((await instances(workflow.id))[0]).toMatchObject({ status: 'running', reason: null });
    expect(await runsOf(taskId)).toHaveLength(1);
  });

  it('#219: a trigger does not start on a status inferred from an unmapped tracker state', async () => {
    const role = 'Dev ' + randomUUID().slice(0, 6);
    await agent(role);
    const taskId = await task();
    await sql`UPDATE tasks SET inferred_status=status WHERE id=${taskId}`;
    const workflow = await create(definition(role));
    expect(await workflows.countMatching(workflow.id)).toBe(0);
    await workflows.workflowTick();
    expect(await instances(workflow.id)).toHaveLength(0);
    // The tracker moves it to the mapped state.
    await sql`UPDATE tasks SET inferred_status=NULL WHERE id=${taskId}`;
    expect(await workflows.countMatching(workflow.id)).toBe(1);
    await workflows.workflowTick();
    expect(await instances(workflow.id)).toHaveLength(1);
  });

  it('a trigger skips a task with a live board run; a manual start waits task_busy behind it', async () => {
    const role = 'Dev ' + randomUUID().slice(0, 6);
    await agent(role);
    const taskId = await task();
    const [board] =
      await sql`INSERT INTO runs(project_id,task_id,provider,prompt,input,status) VALUES(${projectId},${taskId},'claude','board',${sql.json({ projectId })},'running') RETURNING id`;
    const workflow = await create(definition(role));
    await workflows.workflowTick();
    // #136: a task someone already started directly gets no second workflow while that run lives.
    expect(await instances(workflow.id)).toHaveLength(0);
    // A manual start still waits task_busy behind the run.
    await workflows.startInstance(workflow.id, taskId);
    expect((await instances(workflow.id))[0]).toMatchObject({
      status: 'waiting',
      reason: 'task_busy',
    });
    expect(await runsOf(taskId)).toHaveLength(1);
    await sql`UPDATE runs SET status='completed' WHERE id=${board.id}`;
    await workflows.workflowTick();
    expect((await instances(workflow.id))[0].status).toBe('running');
    expect(await runsOf(taskId)).toHaveLength(2);
  });

  it('never creates two step runs for a task with parallel ticks', async () => {
    const role = 'Dev ' + randomUUID().slice(0, 6);
    await agent(role);
    const taskId = await task();
    const first = await create(definition(role));
    const second = await create(definition(role));
    await Promise.all([
      workflows.workflowTick(),
      workflows.workflowTick(),
      workflows.workflowTick(),
    ]);
    expect(await runsOf(taskId)).toHaveLength(1);
    const open = await sql`SELECT workflow_id FROM workflow_instances WHERE task_id=${taskId}`;
    expect(open).toHaveLength(1);
    expect([first.id, second.id]).toContain(open[0].workflow_id);
  });

  it('escalates a workflow whose fixed agent was archived without blocking a good one', async () => {
    const role = 'Dev ' + randomUUID().slice(0, 6);
    const gone = await agent(role);
    await agent(role);
    const bad = definition(role);
    bad.steps[0] = { ...bad.steps[0], targetKind: 'agent', target: gone };
    const badFlow = await create(bad);
    await sql`UPDATE agents SET archived_at=now() WHERE id=${gone}`;
    const badTask = await task();
    await workflows.workflowTick();
    const [escalated] = await instances(badFlow.id);
    expect(escalated).toMatchObject({ status: 'escalated', reason: 'step_failed' });
    expect(escalated.error).toMatch(/archived/);
    expect(await runsOf(badTask)).toHaveLength(0);

    await sql`UPDATE workflows SET enabled=false WHERE id=${badFlow.id}`;
    const good = await create(definition(role));
    const goodTask = await task();
    await workflows.workflowTick();
    expect((await instances(good.id)).find((x: any) => x.task_id === goodTask).status).toBe(
      'running',
    );
  });

  it('cancels an open instance and its queued step run; a repeat is a no-op', async () => {
    const role = 'Cancel ' + randomUUID().slice(0, 8);
    await agent(role);
    const workflow = await create(definition(role));
    const taskId = await task('new');
    const started = await api('POST', `/workflows/${workflow.id}/instances`, { taskId });
    expect(started.status).toBe(201);
    const path = `/workflows/${workflow.id}/instances/${started.body.id}/cancel`;
    const first = await api('POST', path);
    expect(first).toEqual({ status: 200, body: { ok: true, run: 'cancelled' } });
    expect((await instances(workflow.id))[0].status).toBe('cancelled');
    expect((await runsOf(taskId))[0].status).toBe('cancelled');
    expect((await api('POST', path)).body).toEqual({ ok: true, run: null });
    expect(
      (await api('POST', `/workflows/${workflow.id}/instances/${randomUUID()}/cancel`)).status,
    ).toBe(404);
  });

  it('runs a workflow again on a task once its earlier instance ended', async () => {
    const role = 'Rerun ' + randomUUID().slice(0, 8);
    await agent(role);
    const workflow = await create(definition(role, { trigger: null }));
    const taskId = await task('new');
    const first = await api('POST', `/workflows/${workflow.id}/instances`, { taskId });
    expect(first.status).toBe(201);
    // Still open: a second start is refused.
    expect((await api('POST', `/workflows/${workflow.id}/instances`, { taskId })).status).toBe(409);
    await api('POST', `/workflows/${workflow.id}/instances/${first.body.id}/cancel`);
    const second = await api('POST', `/workflows/${workflow.id}/instances`, { taskId });
    expect(second.status).toBe(201);
    expect(second.body.id).not.toBe(first.body.id);
    expect((await instances(workflow.id)).map((i: any) => i.status)).toEqual([
      'cancelled',
      'running',
    ]);
    await api('POST', `/workflows/${workflow.id}/instances/${second.body.id}/cancel`);
  });

  it('refuses a manual start on a disabled workflow or an unknown task', async () => {
    const workflow = await create(definition('Dev'), false);
    const taskId = await task('new');
    expect((await api('POST', `/workflows/${workflow.id}/instances`, { taskId })).status).toBe(409);
    await api('POST', `/workflows/${workflow.id}/enable`);
    expect(
      (await api('POST', `/workflows/${workflow.id}/instances`, { taskId: randomUUID() })).status,
    ).toBe(404);
  });
});
