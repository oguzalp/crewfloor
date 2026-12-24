import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Notes on a run diff on PostgreSQL (#177)', () => {
  let sql: any, review: any, workflows: any;
  let projectId: string;
  const role = 'Coder ' + randomUUID().slice(0, 6);
  const notes = {
    message: 'Almost',
    notes: [
      { path: 'src/a.ts', from: 3, to: 4, code: '+a\n+b', note: 'Use one line' },
      { path: 'src/b.ts', note: 'Rename this file' },
    ],
  };
  const send = (id: string, key = randomUUID(), body: object = notes) =>
    review.sendReview(id, body, key);
  const task = async () =>
    (await sql`INSERT INTO tasks(title) VALUES('Build it') RETURNING id`)[0].id as string;
  const finished = async (taskId: string | null, session: string | null = randomUUID()) => {
    const id = randomUUID();
    const input = { projectId, taskId, provider: 'claude', prompt: 'fixture' };
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,input,session_id,worktree)
      VALUES(${id},${projectId},${taskId},'claude','fixture','completed',${sql.json(input)},
        ${session},'/wt/r')`;
    return id;
  };
  const runs = (taskId: string) =>
    sql`SELECT * FROM runs WHERE task_id=${taskId} ORDER BY created_at`;
  const comments = (taskId: string) => sql`SELECT body FROM task_comments WHERE task_id=${taskId}`;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    review = await import('../apps/api/src/run-review');
    workflows = await import('../apps/api/src/workflows');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'review',${'/test/' + projectId})`;
    const permissions = {
      read: 'allow',
      write: 'allow',
      bash: 'ask',
      push: 'deny',
      merge: 'deny',
      external: 'ask',
    };
    await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs)
      VALUES(${'Rae ' + randomUUID().slice(0, 6)},${role},'claude',${sql.json(permissions)},8)`;
  });
  afterAll(async () => {
    if (projectId)
      await sql`UPDATE runs SET status='completed' WHERE project_id=${projectId} AND status NOT IN ('completed','failed','cancelled','interrupted')`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('continues the session once with every note, also when it is sent twice', async () => {
    const taskId = await task();
    const id = await finished(taskId);
    const key = randomUUID();
    const [a, b] = await Promise.all([send(id, key), send(id, key)]);
    expect(a).toEqual({ sentTo: 'run', runId: key });
    expect(b).toEqual(a);
    expect(await send(id, key)).toEqual(a);
    const all = await runs(taskId);
    expect(all).toHaveLength(2);
    const next = all.find((r: any) => r.id === key);
    expect(next.input).toMatchObject({ worktree: '/wt/r' });
    for (const part of ['Almost', '`src/a.ts`, lines 3–4', '+a\n+b', 'Use one line', '`src/b.ts`'])
      expect(next.prompt).toContain(part);
    expect(await comments(taskId)).toHaveLength(0);
  });

  it('refuses notes on a diff the agent has changed since', async () => {
    const session = randomUUID();
    const taskId = await task();
    const old = await finished(taskId, session);
    const newest = await finished(taskId, session);
    expect(await review.newestOfSession(session)).toBe(newest);
    await expect(send(old)).rejects.toThrow('newest run');
    expect(await send(newest)).toMatchObject({ sentTo: 'run' });
  });

  it('becomes one task comment while another run works or without a session', async () => {
    const taskId = await task();
    const id = await finished(taskId);
    const other = await finished(taskId);
    await sql`UPDATE runs SET status='running' WHERE id=${other}`;
    const key = randomUUID();
    expect(await send(id, key)).toEqual({
      sentTo: 'comment',
      reason: 'A run is still working on this',
    });
    await send(id, key);
    const rows = await comments(taskId);
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toContain('Rename this file');

    const silent = await task();
    expect(await send(await finished(silent, null))).toMatchObject({ sentTo: 'comment' });
    expect(await runs(silent)).toHaveLength(1);
    // Nowhere to keep them without a task: the page keeps the notes.
    expect(await send(await finished(null, null))).toMatchObject({ sentTo: 'none' });
  });

  it('answers the workflow stopped on the run, and comments when it is at another step', async () => {
    const [w] = await sql`INSERT INTO workflows(name,project_id,enabled)
      VALUES(${'Review ' + randomUUID()},${projectId},true) RETURNING id`;
    for (const [i, name] of ['Build', 'Check'].entries())
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition)
        VALUES(${w.id},${i},${name},'role',${role},'Do it',
          ${sql.json(i ? { on_complete: { end: true } } : { on_complete: { step: 'Check' } })})`;
    const taskId = await task();
    await workflows.startInstance(w.id, taskId);
    const [run] = await runs(taskId);
    await sql`UPDATE runs SET status='failed', session_id=${randomUUID()}, worktree='/wt/r' WHERE id=${run.id}`;
    const stop = (status: string, reason: string | null) =>
      sql`UPDATE workflow_instances SET status=${status}, reason=${reason} WHERE task_id=${taskId}`;
    await stop('running', null);
    expect(await send(run.id)).toMatchObject({
      sentTo: 'comment',
      reason: "The task's workflow is at another step",
    });
    await stop('escalated', 'step_failed');
    const sent = await send(run.id);
    expect(sent.sentTo).toBe('run');
    const [inst] =
      await sql`SELECT status, current_run_id FROM workflow_instances WHERE task_id=${taskId}`;
    expect(inst).toMatchObject({ status: 'running', current_run_id: sent.runId });
  });

  it('answers 404 for an unknown run and refuses an empty review', async () => {
    await expect(send(randomUUID())).rejects.toThrow('Run not found');
    await expect(send(await finished(null), randomUUID(), { notes: [] })).rejects.toThrow(
      'Add a note first',
    );
  });
});
