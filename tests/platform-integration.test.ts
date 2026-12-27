import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Platform tools API on PostgreSQL (#47)', () => {
  let sql: any, service: any, workflows: any, token: any, platform: any, assign: any;
  let projectId: string, sourceId: string, role: string, server: any, base: string;
  const permissions = (external: string) => ({
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external,
  });
  const agent = async (external = 'ask') =>
    (
      await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs) VALUES(${'P ' + randomUUID().slice(0, 8)},${role},'claude',${sql.json(permissions(external))},8) RETURNING id`
    )[0].id as string;
  const task = async (tracker = false) =>
    (
      await sql`INSERT INTO tasks(title,description${tracker ? sql`,source_id` : sql``}) VALUES('Fix login','The form 500s'${tracker ? sql`,${sourceId}` : sql``}) RETURNING id`
    )[0].id as string;
  /** A running run with a minted token, as dispatch() leaves it once the runner reports running. */
  const activeRun = async (opts: { taskId?: string | null; external?: string | null } = {}) => {
    const { token: raw, hash } = token.mintPlatformToken();
    const id = randomUUID();
    const external = opts.external === undefined ? 'ask' : opts.external;
    const agentId = external ? await agent(external) : null;
    const input = {
      projectId,
      platformTokenHash: hash,
      ...(external ? { permissions: permissions(external) } : {}),
    };
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,input,agent_id)
      VALUES(${id},${projectId},${opts.taskId ?? null},'claude','platform fixture','running',${sql.json(input)},${agentId})`;
    return { id, token: raw as string, run: await token.authorizeRun(id, raw) };
  };
  const post = (runId: string, tool: string, body: object, runToken?: string) =>
    fetch(`${base}/api/v1/runner/runs/${runId}/platform/${tool}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(runToken ? { 'x-crewfloor-run-token': runToken } : {}),
      },
      body: JSON.stringify(body),
    });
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
  const runStatus = async (id: string) =>
    (await sql`SELECT status FROM runs WHERE id=${id}`)[0].status;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    workflows = await import('../apps/api/src/workflows');
    token = await import('../apps/api/src/platform-token');
    platform = await import('../apps/api/src/platform');
    assign = await import('../apps/api/src/platform-assign');
    // express is a dependency of apps/api only.
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', (await import('../apps/api/src/platform-routes')).platformRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'platform',${'/test/' + projectId})`;
    sourceId = (
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Platform src ' + randomUUID()},'fake','infinity') RETURNING id`
    )[0].id;
    role = 'Plat ' + randomUUID().slice(0, 6);
  });
  afterAll(async () => {
    server?.close();
    if (projectId)
      await sql`UPDATE runs SET status='completed' WHERE project_id=${projectId} AND status NOT IN ('completed','failed','cancelled','interrupted')`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('mints a token at dispatch: the runner gets it, the run keeps only its hash', async () => {
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date().toISOString() })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    const id = randomUUID();
    await sql`INSERT INTO runs(id,project_id,provider,prompt,input) VALUES(${id},${projectId},'claude','dispatch fixture',${sql.json({ projectId })})`;
    await service.dispatch();
    const [run] = await sql`SELECT status, input FROM runs WHERE id=${id}`;
    const [launch] = await sql`SELECT payload FROM commands WHERE run_id=${id} AND type='launch'`;
    expect(run.status).toBe('dispatching');
    expect(launch.payload.platformToken).toMatch(/^[\w-]{43}$/);
    expect(launch.payload.platformTokenHash).toBeUndefined();
    expect(run.input.platformTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(run.input)).not.toContain(launch.payload.platformToken);
    expect((await token.authorizeRun(id, launch.payload.platformToken)).id).toBe(id);
  });

  it('refuses a wrong, missing or other run token, and a finished run token', async () => {
    const a = await activeRun();
    const b = await activeRun();
    expect((await post(a.id, 'read_task', {}, a.token)).status).toBe(200);
    expect((await post(a.id, 'read_task', {})).status).toBe(401);
    expect((await post(a.id, 'read_task', {}, b.token)).status).toBe(401);
    expect((await post(a.id, 'read_task', {}, 'x'.repeat(43))).status).toBe(401);
    expect((await post(a.id, 'nope', {}, a.token)).status).toBe(404);
    await event(a.id, 'status', { status: 'completed' }, 1);
    const refused = await post(a.id, 'report_progress', { text: 'late' }, a.token);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toMatch(/finished/);
    // A retry is a new run: the old token never works for it.
    const [old] = await sql`SELECT input FROM runs WHERE id=${a.id}`;
    const retry = await service.enqueueRun({ ...old.input, provider: 'claude', prompt: 'again' });
    expect(retry.input.platformTokenHash).toBeUndefined();
  });

  it('read_task returns the task and report_progress stays out of the final answer', async () => {
    const taskId = await task();
    const { id, token: t, run } = await activeRun({ taskId });
    const read = await (await post(id, 'read_task', {}, t)).json();
    expect(read).toMatchObject({
      task: { id: taskId, title: 'Fix login', brief: 'The form 500s' },
      handoff: null,
    });
    await event(id, 'message', { text: 'The answer.' }, 1);
    await platform.reportProgress(run, { text: 'Half way', percent: 50 });
    const [progress] =
      await sql`SELECT data FROM events WHERE run_id=${id} AND data->>'kind'='progress'`;
    expect(progress.data).toEqual({ kind: 'progress', text: 'Half way', percent: 50 });
    const { finalAnswer } = await import('../apps/api/src/run-result');
    const { db } = await import('../apps/api/src/db');
    expect(await finalAnswer(db, id)).toBe('The answer.');
  });

  it('comment queues a tracker comment, and only a note for a local task', async () => {
    const tracker = await activeRun({ taskId: await task(true) });
    await platform.comment(tracker.run, { text: 'Found the cause' });
    const outbox =
      await sql`SELECT op, payload FROM task_outbox WHERE task_id=${tracker.run.taskId} AND op='comment'`;
    expect(outbox).toHaveLength(1);
    expect(outbox[0].payload.body).toMatch(/\(Crewfloor\): Found the cause$/);
    const local = await activeRun({ taskId: await task() });
    await platform.comment(local.run, { text: 'Local note' });
    expect(await sql`SELECT 1 FROM task_outbox WHERE task_id=${local.run.taskId}`).toHaveLength(0);
    const [note] =
      await sql`SELECT data FROM events WHERE run_id=${local.id} AND data->>'kind'='comment'`;
    expect(note.data.text).toBe('Local note');
  });

  it('handoff is recorded once and moves the workflow along on_handoff', async () => {
    const [w] =
      await sql`INSERT INTO workflows(name,project_id,enabled) VALUES(${'Plat ' + randomUUID()},${projectId},true) RETURNING id`;
    await agent();
    const flow = [
      ['Develop', { on_handoff: { step: 'QA' } }],
      ['QA', { on_complete: { end: true } }],
    ] as const;
    for (const [i, [name, transition]] of flow.entries())
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES(${w.id},${i},${name},'role',${role},${name + ': {{handoff}}'},${sql.json(transition)})`;
    const taskId = await task();
    await workflows.startInstance(w.id, taskId);
    const [develop] = await sql`SELECT id FROM runs WHERE task_id=${taskId}`;
    const { token: raw, hash } = token.mintPlatformToken();
    await sql`UPDATE runs SET status='running', input=input || ${sql.json({ platformTokenHash: hash })} WHERE id=${develop.id}`;
    const body = { summary: 'Patched the handler', payload: { files: ['login.ts'] } };
    expect((await post(develop.id, 'handoff', body, raw)).status).toBe(200);
    expect((await post(develop.id, 'handoff', body, raw)).status).toBe(409);
    await event(develop.id, 'status', { status: 'completed', worktree: '/wt/p' }, 1);
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${develop.id}`;
    await workflows.workflowTick();
    const [qa] =
      await sql`SELECT id, prompt FROM runs WHERE task_id=${taskId} AND id<>${develop.id}`;
    expect(qa.prompt).toContain('QA: Patched the handler');
    expect(qa.prompt).toContain('"login.ts"');
    const { token: qaToken, hash: qaHash } = token.mintPlatformToken();
    await sql`UPDATE runs SET status='running', input=input || ${sql.json({ platformTokenHash: qaHash })} WHERE id=${qa.id}`;
    const read = await (await post(qa.id, 'read_task', {}, qaToken)).json();
    expect(read.handoff).toContain('Patched the handler');
  });

  it('report_tests stores one row per suite, replaces a repeat and caps the suites (#10)', async () => {
    const { id, token: t } = await activeRun({ taskId: await task() });
    const unit = { suite: 'unit', passed: 8, failed: 2, failures: [{ name: 'login 500s' }] };
    expect((await post(id, 'report_tests', unit, t)).status).toBe(200);
    expect(
      (await post(id, 'report_tests', { ...unit, passed: 10, failed: 0, failures: [] }, t)).status,
    ).toBe(200);
    expect(
      (await post(id, 'report_tests', { suite: 'unit', passed: -1, failed: 0 }, t)).status,
    ).toBe(400);
    const rows = await platform.runTests(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      suite: 'unit',
      passed: 10,
      failed: 0,
      failures: [],
      coverage: null,
    });
    for (let i = 1; i < 20; i++)
      expect(
        (
          await post(
            id,
            'report_tests',
            { suite: `s${i}`, passed: 1, failed: 0, coverage: 75.5 },
            t,
          )
        ).status,
      ).toBe(200);
    const over = await post(id, 'report_tests', { suite: 'one more', passed: 1, failed: 0 }, t);
    expect(over.status).toBe(409);
    expect((await platform.runTests(id)).find((r: any) => r.suite === 's1').coverage).toBe(75.5);
  });

  it('require_tests sends a successful step with failing tests back, and escalates without a route (#10)', async () => {
    await agent();
    const flow = async (develop: object) => {
      const [w] =
        await sql`INSERT INTO workflows(name,project_id,enabled) VALUES(${'Tests ' + randomUUID()},${projectId},true) RETURNING id`;
      const steps = [
        ['Develop', develop],
        ['QA', { on_complete: { end: true } }],
      ] as const;
      for (const [i, [name, transition]] of steps.entries())
        await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES(${w.id},${i},${name},'role',${role},${name + ': {{handoff}}'},${sql.json(transition)})`;
      const taskId = await task();
      await workflows.startInstance(w.id, taskId);
      const [run] = await sql`SELECT id FROM runs WHERE task_id=${taskId}`;
      const { token: raw, hash } = token.mintPlatformToken();
      await sql`UPDATE runs SET status='running', input=input || ${sql.json({ platformTokenHash: hash })} WHERE id=${run.id}`;
      return { taskId, runId: run.id as string, raw };
    };
    const finish = async (runId: string) => {
      await event(runId, 'status', { status: 'completed', worktree: '/wt/t' }, 1);
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
      await workflows.workflowTick();
    };

    const looped = await flow({
      on_outcome: { success: { step: 'QA' }, failed: { back: 'Develop' } },
      require_tests: {},
    });
    await post(looped.runId, 'report_tests', { suite: 'unit', passed: 3, failed: 1 }, looped.raw);
    await post(looped.runId, 'handoff', { summary: 'Done', status: 'success' }, looped.raw);
    await finish(looped.runId);
    const [first] = await sql`SELECT outcome, report FROM runs WHERE id=${looped.runId}`;
    expect(first.outcome).toBe('failed');
    expect(first.report.warnings).toContain('Tests failed: unit (1)');
    const [again] =
      await sql`SELECT r.prompt FROM runs r WHERE r.task_id=${looped.taskId} AND r.id<>${looped.runId}`;
    expect(again.prompt).toMatch(/^Develop:/);

    const stuck = await flow({ on_complete: { step: 'QA' }, require_tests: {} });
    await finish(stuck.runId);
    const [inst] =
      await sql`SELECT status, reason, error FROM workflow_instances WHERE task_id=${stuck.taskId}`;
    expect(inst).toMatchObject({ status: 'escalated', reason: 'tests_gate' });
    expect(inst.error).toMatch(/no test results/);
  });

  it('request_approval waits in the inbox and resumes the run once decided', async () => {
    const { id, run } = await activeRun();
    const approvalId = randomUUID();
    const ask = { approvalId, question: 'Ship it?', options: ['yes', 'no'] };
    expect(await platform.requestApproval(run, ask)).toEqual({ approvalId, decision: null });
    expect(await platform.requestApproval(run, ask)).toEqual({ approvalId, decision: null });
    expect(await sql`SELECT 1 FROM approvals WHERE id=${approvalId}`).toHaveLength(1);
    expect(await runStatus(id)).toBe('waiting_approval');
    await expect(service.resolveApproval(approvalId, 'allow', true)).rejects.toThrow(
      /never remembered/,
    );
    await service.resolveApproval(approvalId, 'allow');
    expect(await platform.requestApproval(run, ask)).toEqual({ approvalId, decision: 'allow' });
    expect(await runStatus(id)).toBe('running');
    const other = await activeRun();
    await expect(platform.requestApproval(other.run, ask)).rejects.toThrow(/taken/);
  });

  it('assign_task files a sub-task and queues its run when external is allowed', async () => {
    const parent = await task();
    const { id, run } = await activeRun({ taskId: parent, external: 'allow' });
    const target = await agent();
    const body = {
      requestId: randomUUID(),
      title: 'Write tests',
      brief: 'Cover login',
      agentOrRole: target,
    };
    const first = await assign.assignTask(run, body);
    expect(first).toMatchObject({ status: 'assigned', runId: body.requestId });
    expect(await assign.assignTask(run, body)).toEqual(first);
    const [sub] = await sql`SELECT * FROM tasks WHERE id=${first.taskId}`;
    expect(sub).toMatchObject({ parent_id: parent, title: 'Write tests', status: 'new' });
    const [queued] = await sql`SELECT * FROM runs WHERE id=${body.requestId}`;
    expect(queued).toMatchObject({ status: 'queued', agent_id: target, task_id: sub.id });
    expect(queued.input.assignedBy).toBe(id);
    // By role, under a sub-task; never under another task's tree.
    // #192: text from a webhook goes on in the brief, so its limits go along.
    const tainted = { ...run, input: { ...run.input, outsideText: true } };
    const passedOn = { ...body, requestId: randomUUID() };
    await assign.assignTask(tainted, passedOn);
    const [limited] = await sql`SELECT input FROM runs WHERE id=${passedOn.requestId}`;
    expect(limited.input).toMatchObject({ outsideText: true, permissions: { merge: 'deny' } });
    expect(limited.input.permissions.bash).not.toBe('allow');
    const byRole = await assign.assignTask(run, {
      requestId: randomUUID(),
      title: 'Review',
      agentOrRole: role,
      parentTaskId: sub.id,
    });
    expect(byRole.status).toBe('assigned');
    await expect(
      assign.assignTask(run, {
        requestId: randomUUID(),
        title: 'X',
        agentOrRole: role,
        parentTaskId: await task(),
      }),
    ).rejects.toThrow(/only go under/);
    await expect(
      assign.assignTask(run, { requestId: randomUUID(), title: 'X', agentOrRole: 'No such role' }),
    ).rejects.toThrow(/No active agent/);
  });

  it('assign_task asks the inbox under external ask and is refused under deny', async () => {
    const { id, run } = await activeRun({ taskId: await task(), external: 'ask' });
    const body = { requestId: randomUUID(), title: 'Ask first', agentOrRole: role };
    expect(await assign.assignTask(run, body)).toEqual({ status: 'pending' });
    expect(await runStatus(id)).toBe('waiting_approval');
    await service.resolveApproval(body.requestId, 'deny');
    expect(await assign.assignTask(run, body)).toEqual({ status: 'denied' });
    expect(await sql`SELECT 1 FROM tasks WHERE title='Ask first'`).toHaveLength(0);

    const allowed = { requestId: randomUUID(), title: 'Ask then go', agentOrRole: role };
    expect(await assign.assignTask(run, allowed)).toEqual({ status: 'pending' });
    await service.resolveApproval(allowed.requestId, 'allow');
    expect(await assign.assignTask(run, allowed)).toMatchObject({ status: 'assigned' });
    expect(await runStatus(id)).toBe('running');

    const denied = await activeRun({ external: 'deny' });
    const res = await post(
      denied.id,
      'assign_task',
      { requestId: randomUUID(), title: 'No', agentOrRole: role },
      denied.token,
    );
    expect(res.status).toBe(403);
  });
});
