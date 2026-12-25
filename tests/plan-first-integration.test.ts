import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Plan first on PostgreSQL (#188)', () => {
  let sql: any, service: any, upload: any, deliverables: any, workflows: any, items: any;
  let continueRun: any, projectId: string, agentId: string;
  const agents: Record<string, string> = {};
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'allow',
    push: 'ask',
    merge: 'deny',
    external: 'ask',
  };

  const launch = (taskId: string | null, more: object = {}) =>
    service.enqueueRun({ projectId, taskId, agentId, prompt: 'Fix it', planFirst: true, ...more });
  const event = (runId: string, type: string, data: object) =>
    service.ingest({
      id: randomUUID(),
      runId,
      sourceId: randomUUID(),
      sequence: 0,
      type,
      data,
      at: new Date().toISOString(),
    });
  const begin = async (run: { id: string; taskId: string }, session: string) => {
    await sql`UPDATE runs SET worktree=${'/wt/' + session}, input=input || '{"worktree":null}' WHERE id=${run.id}`;
    await event(run.id, 'status', { status: 'running' });
    await event(run.id, 'session', { provider: 'claude', nativeId: session, root: true });
  };
  const add = (run: { id: string; taskId: string }, text: string) => {
    const body = Buffer.from(text);
    const sha256 = createHash('sha256').update(body).digest('hex');
    const header = encodeURIComponent(JSON.stringify({ name: 'plan.md', sha256 }));
    return upload.addDeliverable({ id: run.id, taskId: run.taskId }, header, body);
  };
  const end = (runId: string, status = 'completed') => event(runId, 'status', { status });
  /** A task whose plan waits for an answer. */
  const planned = async (text = '# Plan') => {
    const taskId = await task();
    const session = randomUUID();
    const run = await launch(taskId);
    await begin(run, session);
    if (text) await add(run, text);
    await end(run.id);
    return { taskId, session, run };
  };
  const task = async () =>
    (await sql`INSERT INTO tasks(title) VALUES('Fix login') RETURNING id`)[0].id as string;
  const status = async (taskId: string) =>
    (await sql`SELECT status FROM tasks WHERE id=${taskId}`)[0].status;
  const cards = (taskId: string) =>
    sql`SELECT a.* FROM approvals a JOIN runs r ON r.id=a.run_id
      WHERE r.task_id=${taskId} AND a.decision IS NULL`;
  const runs = (taskId: string) =>
    sql`SELECT * FROM runs WHERE task_id=${taskId} ORDER BY created_at`;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    upload = await import('../apps/api/src/deliverable-upload');
    deliverables = await import('../apps/api/src/deliverables');
    workflows = await import('../apps/api/src/workflows');
    items = await import('../apps/api/src/notification-items');
    ({ continueRun } = await import('../apps/api/src/continue-run'));
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'plan',${'/test/' + projectId})`;
    for (const runtime of ['claude', 'openrouter'])
      [{ id: agents[runtime] }] =
        await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs)
          VALUES(${'Pia ' + randomUUID().slice(0, 6)},'Planner',${runtime},${sql.json(permissions)},8) RETURNING id`;
    agentId = agents.claude!;
  });
  beforeEach(async () => {
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
    await sql`UPDATE approvals SET decision='expired', resolved_at=now() WHERE decision IS NULL`;
  });
  afterAll(async () => {
    if (projectId) {
      await sql`UPDATE runs SET status='completed' WHERE project_id=${projectId} AND status NOT IN ('completed','failed','cancelled','interrupted')`;
      await sql`DELETE FROM workflow_instances WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
      await sql`UPDATE workflows SET enabled=false WHERE project_id=${projectId}`;
    }
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('plans without write access, and the stored prompt stays the person’s', async () => {
    const run = await launch(await task());
    expect(run.input.permissions).toEqual({
      read: 'allow',
      write: 'deny',
      bash: 'ask',
      push: 'deny',
      merge: 'deny',
      external: 'deny',
    });
    expect(run.input.disallowedTools).toContain('Write');
    expect(run.prompt).toBe('Fix it');
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date().toISOString() })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    await service.dispatch();
    const [command] =
      await sql`SELECT payload FROM commands WHERE run_id=${run.id} AND type='launch'`;
    expect(command.payload.prompt).toMatch(/^Fix it\n\nPlan first: do not carry this out yet/);
    expect(command.payload.planFirst).toBe(true);
  });

  it('is refused without a task or an agent, and for OpenRouter', async () => {
    await expect(launch(null)).rejects.toThrow('needs a task');
    const taskId = await task();
    await expect(launch(taskId, { agentId: undefined, provider: 'claude' })).rejects.toThrow(
      'needs an agent',
    );
    await expect(launch(taskId, { agentId: agents.openrouter })).rejects.toThrow(/OpenRouter/);
  });

  it('asks once with a card, tells it as Needs you, and starts no workflow meanwhile', async () => {
    const since = new Date(Date.now() - 1000);
    const { taskId, run } = await planned();
    const [w] = await sql`INSERT INTO workflows(name,project_id,enabled,trigger)
      VALUES(${'P ' + randomUUID()},${projectId},true,'{"status":"in_progress"}') RETURNING id`;
    expect(await status(taskId)).toBe('in_progress');
    const [card, ...more] = await cards(taskId);
    expect(more).toEqual([]);
    expect(card.request).toMatchObject({ kind: 'plan', name: 'plan.md', version: 1 });
    const started = () => sql`SELECT 1 FROM workflow_instances WHERE task_id=${taskId}`;
    await workflows.workflowTick();
    expect(await started()).toHaveLength(0);
    const told = await items.notificationItems(sql, ['needs_you', 'run_done'], since);
    const mine = told.filter((x: any) => x.id === card.id || x.id === run.id);
    expect(mine.map((x: any) => x.title)).toEqual([expect.stringMatching(/has a plan ready/)]);
    await sql`UPDATE workflows SET enabled=false WHERE id=${w.id}`;
    const [file] = await deliverables.runDeliverables(run.id);
    expect(file.plan).toBe(true);
  });

  it('approving twice starts one run in the same session with the agent’s permissions', async () => {
    const { taskId, session } = await planned();
    const [card] = await cards(taskId);
    await Promise.all([
      service.resolveApproval(card.id, 'allow'),
      service.resolveApproval(card.id, 'allow'),
    ]);
    const all = await runs(taskId);
    expect(all).toHaveLength(2);
    const next = all.find((r: any) => r.id === card.id);
    expect(next.input).toMatchObject({ sessionId: session, worktree: '/wt/' + session });
    expect(next.input.permissions).toEqual(permissions);
    expect(next.input).not.toHaveProperty('planFirst');
    expect(next.prompt).toContain('approved your plan "plan.md" (version 1)');
    expect(await cards(taskId)).toHaveLength(0);
    // The real run ends as any other.
    await begin(next, session);
    await end(next.id);
    expect(await status(taskId)).toBe('review');
    expect(await cards(taskId)).toHaveLength(0);
  });

  it('approving the file on the task answers the card', async () => {
    const { taskId, run } = await planned();
    const [card] = await cards(taskId);
    const [file] = await deliverables.runDeliverables(run.id);
    expect(await deliverables.decideDeliverable(file.id, { decision: 'approve' }, null)).toEqual({
      state: 'approved',
      runId: card.id,
    });
    expect(await runs(taskId)).toHaveLength(2);
    expect(await cards(taskId)).toHaveLength(0);
  });

  it('keeps planning after a note, and asks again about the new version', async () => {
    const { taskId, session, run } = await planned();
    const [file] = await deliverables.runDeliverables(run.id);
    const change = { decision: 'request_changes', note: 'Add tests' };
    const sent = await deliverables.decideDeliverable(file.id, change, null);
    expect(sent.sentTo).toBe('run');
    expect(await cards(taskId)).toHaveLength(0);
    const again = (await runs(taskId)).find((r: any) => r.id === sent.runId);
    expect(again.input).toMatchObject({ planFirst: true, permissions: { write: 'deny' } });
    await begin(again, session);
    await add({ id: again.id, taskId }, '# Plan with tests');
    await end(again.id);
    const [card] = await cards(taskId);
    expect(card).toMatchObject({ run_id: again.id, request: { version: 2 } });

    // A round that hands over nothing new still leaves the last plan to answer.
    const idle = await continueRun(again.id, 'Are you sure?', randomUUID());
    expect(await cards(taskId)).toHaveLength(0);
    await begin(idle, session);
    await end(idle.id);
    expect((await cards(taskId))[0]).toMatchObject({ run_id: idle.id, request: { version: 2 } });
  });

  it('dismissing starts nothing and puts the task back', async () => {
    const { taskId } = await planned();
    const [card] = await cards(taskId);
    await service.resolveApproval(card.id, 'deny');
    expect(await status(taskId)).toBe('new');
    expect(await runs(taskId)).toHaveLength(1);
    await expect(service.resolveApproval(card.id, 'allow')).rejects.toThrow('already resolved');
  });

  it('leaves no card without a plan or after a failure', async () => {
    const { taskId } = await planned('');
    expect(await cards(taskId)).toHaveLength(0);
    expect(await status(taskId)).toBe('blocked');
    const other = await task();
    const run = await launch(other);
    await begin(run, randomUUID());
    await add(run, '# Half');
    await end(run.id, 'failed');
    expect(await cards(other)).toHaveLength(0);
  });

  it('keeps the card when the session cannot go on', async () => {
    const { taskId } = await planned();
    const [card] = await cards(taskId);
    // Someone started the task by hand in the meantime.
    await launch(taskId, { planFirst: undefined });
    await expect(service.resolveApproval(card.id, 'allow')).rejects.toThrow(/still working/);
    expect(await cards(taskId)).toHaveLength(1);
    expect(await runs(taskId)).toHaveLength(2);
  });
});
