import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Deliverables on PostgreSQL (#159)', () => {
  let sql: any, service: any, workflows: any, token: any, deliverables: any;
  let projectId: string, role: string, server: any, base: string;

  const task = async () =>
    (await sql`INSERT INTO tasks(title) VALUES('Write the report') RETURNING id`)[0].id as string;
  const mint = async (runId: string) => {
    const { token: raw, hash } = token.mintPlatformToken();
    await sql`UPDATE runs SET status='running',
      input = input || ${sql.json({ platformTokenHash: hash })} WHERE id=${runId}`;
    return raw as string;
  };
  const activeRun = async (taskId: string | null, provider = 'claude') => {
    const id = randomUUID();
    const input = { projectId, taskId, provider, prompt: 'fixture' };
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,input)
      VALUES(${id},${projectId},${taskId},${provider},'fixture','running',${sql.json(input)})`;
    return { id, token: await mint(id) };
  };
  const add = async (
    run: { id: string; token: string },
    name: string,
    content: string | Buffer,
    over: { sha256?: string; token?: string } = {},
  ) => {
    const body = Buffer.from(content as string);
    const meta = { name, sha256: over.sha256 ?? createHash('sha256').update(body).digest('hex') };
    const res = await fetch(`${base}/api/v1/runner/runs/${run.id}/platform/add_deliverable`, {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'x-crewfloor-run-token': over.token ?? run.token,
        'x-crewfloor-deliverable': encodeURIComponent(JSON.stringify(meta)),
      },
      body: new Uint8Array(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const files = async (taskId: string) =>
    (await (await fetch(`${base}/api/v1/tasks/${taskId}/deliverables`)).json()) as {
      items: any[];
      workflowOpen: boolean;
    };
  const decide = (id: string, body: object) => deliverables.decideDeliverable(id, body, null);
  const newest = async (taskId: string, name: string) =>
    (await files(taskId)).items.find((d) => d.name === name && d.latest);
  /** Ends a run with a session, aged past the 10 s guard. */
  const end = (runId: string, session: string | null = randomUUID()) =>
    sql`UPDATE runs SET status='completed', session_id=${session}, worktree='/wt/d',
      updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
  const instance = async (taskId: string) =>
    (await sql`SELECT * FROM workflow_instances WHERE task_id=${taskId}`)[0];
  const runs = (taskId: string) =>
    sql`SELECT r.*, s.name AS step FROM runs r
      LEFT JOIN workflow_steps s ON s.id::text = r.input->>'stepId'
      WHERE r.task_id=${taskId} ORDER BY r.created_at`;
  const card = async (taskId: string) =>
    (
      await sql`SELECT a.* FROM approvals a JOIN runs r ON r.id=a.run_id
        WHERE r.task_id=${taskId} AND a.decision IS NULL`
    )[0];

  /** Write (waits on its deliverables) → Publish. */
  const flow = async (last = false) => {
    const [w] = await sql`INSERT INTO workflows(name,project_id,enabled)
      VALUES(${'Files ' + randomUUID()},${projectId},true) RETURNING id`;
    const write = {
      on_complete: last ? { end: true } : { step: 'Publish' },
      review_if: ['deliverables'],
    };
    const steps = last
      ? [['Write', write]]
      : [
          ['Write', write],
          ['Publish', { on_complete: { end: true } }],
        ];
    for (const [i, [name, transition]] of steps.entries())
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition)
        VALUES(${w.id},${i},${name},'role',${role},${'Do {{task.title}}'},${sql.json(transition)})`;
    const taskId = await task();
    await workflows.startInstance(w.id, taskId);
    const run = (await runs(taskId))[0];
    return { taskId, run: { id: run.id as string, token: await mint(run.id) } };
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    workflows = await import('../apps/api/src/workflows');
    token = await import('../apps/api/src/platform-token');
    deliverables = await import('../apps/api/src/deliverables');
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', (await import('../apps/api/src/platform-routes')).platformRoutes);
    app.use('/api/v1', deliverables.deliverableRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'files',${'/test/' + projectId})`;
    role = 'Writer ' + randomUUID().slice(0, 6);
    const permissions = {
      read: 'allow',
      write: 'allow',
      bash: 'ask',
      push: 'deny',
      merge: 'deny',
      external: 'ask',
    };
    await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs)
      VALUES(${'Mina ' + randomUUID().slice(0, 6)},${role},'claude',${sql.json(permissions)},8)`;
  });
  afterAll(async () => {
    server?.close();
    // Parallel steps and branch hand-offs block the 0077 down file in later migration round trips.
    const mine = sql`SELECT id FROM workflow_instances WHERE workflow_id IN
      (SELECT id FROM workflows WHERE project_id=${projectId})`;
    await sql`DELETE FROM workflow_branch_runs WHERE instance_id IN (${mine})`;
    await sql`DELETE FROM handoffs WHERE instance_id IN (${mine})`;
    await sql`UPDATE workflow_instances SET current_step_id=NULL WHERE id IN (${mine})`;
    await sql`DELETE FROM workflow_steps WHERE target_kind='parallel'
      AND workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
    if (projectId)
      await sql`UPDATE runs SET status='completed' WHERE project_id=${projectId} AND status NOT IN ('completed','failed','cancelled','interrupted')`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('stores versions: new content waits again, the same content adds nothing', async () => {
    const taskId = await task();
    const run = await activeRun(taskId);
    expect((await add(run, 'report.md', '# One')).body).toMatchObject({ version: 1 });
    await decide((await newest(taskId, 'report.md')).id, { decision: 'approve' });
    expect((await add(run, 'report.md', '# One')).body).toMatchObject({
      version: 1,
      unchanged: true,
    });
    expect((await newest(taskId, 'report.md')).state).toBe('approved');
    // Another run on the task continues the same file.
    const later = await activeRun(taskId);
    expect((await add(later, 'report.md', '# Two')).body).toMatchObject({ version: 2 });
    const { items } = await files(taskId);
    expect(items.map((d) => [d.version, d.state, d.latest])).toEqual([
      [2, 'waiting', true],
      [1, 'approved', false],
    ]);
    expect(items[0]).toMatchObject({ mime: 'text/markdown', size: 5 });
    expect(items[0]).not.toHaveProperty('content');
    const old = await fetch(`${base}/api/v1/deliverables/${items[1].id}/content`);
    expect(await old.text()).toBe('# One');
    await expect(decide(items[1].id, { decision: 'approve' })).rejects.toThrow(/newer version/);
  });

  it('adds one version when the same file arrives twice at once', async () => {
    const taskId = await task();
    const run = await activeRun(taskId);
    const both = await Promise.all([add(run, 'a.txt', 'same'), add(run, 'a.txt', 'same')]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect((await files(taskId)).items).toHaveLength(1);
  });

  it('keeps the files of runs without a task apart', async () => {
    const [a, b] = [await activeRun(null), await activeRun(null)];
    await add(a, 'note.txt', 'one');
    expect((await add(b, 'note.txt', 'two')).body.version).toBe(1);
    const [mine] = await deliverables.runDeliverables(a.id);
    expect(mine).toMatchObject({ taskId: null, latest: true });
    expect(await decide(mine.id, { decision: 'request_changes', note: 'Shorter' })).toMatchObject({
      sentTo: 'none',
    });
  });

  it('refuses a bad token, hash, name, size and a 21st file', async () => {
    const run = await activeRun(await task());
    expect((await add(run, 'a.txt', 'x', { token: 'y'.repeat(43) })).status).toBe(401);
    expect((await add(run, 'a.txt', 'x', { sha256: '0'.repeat(64) })).body.error).toMatch(
      /damaged/,
    );
    expect((await add(run, '../a.txt', 'x')).body.error).toMatch(/without a folder/);
    expect((await add(run, '.env', 'x')).body.error).toMatch(/\.env/);
    expect((await add(run, 'empty.txt', '')).body.error).toMatch(/empty/);
    const big = await add(run, 'big.bin', Buffer.alloc(10 * 1024 * 1024 + 1));
    expect(big.body.error).toBe('A deliverable can be at most 10 MB');
    expect((await add(run, 'max.bin', Buffer.alloc(10 * 1024 * 1024))).status).toBe(200);
    for (let i = 1; i < 20; i++) expect((await add(run, `f${i}.txt`, 'x')).status).toBe(200);
    const over = await add(run, 'one-more.txt', 'x');
    expect([over.status, over.body.error]).toEqual([409, 'A run can add at most 20 deliverables']);
    // The same content of a file it already added is still fine.
    expect((await add(run, 'f1.txt', 'x')).body.unchanged).toBe(true);
  });

  it('serves images inline and everything else as an attachment that cannot run', async () => {
    const taskId = await task();
    const run = await activeRun(taskId);
    await add(run, 'page.html', '<script>alert(1)</script>');
    await add(run, 'logo.svg', '<svg onload="alert(1)"/>');
    await add(run, 'dot.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]));
    const head = async (name: string) =>
      (await fetch(`${base}/api/v1/deliverables/${(await newest(taskId, name)).id}/content`))
        .headers;
    for (const name of ['page.html', 'logo.svg']) {
      const h = await head(name);
      expect(h.get('content-type')).toBe('application/octet-stream');
      expect(h.get('content-disposition')).toContain('attachment');
      expect(h.get('x-content-type-options')).toBe('nosniff');
      expect(h.get('content-security-policy')).toContain('sandbox');
    }
    const png = await head('dot.png');
    expect(png.get('content-type')).toBe('image/png');
    expect(png.get('content-disposition')).toBeNull();
  });

  it('continues the newest run of the session with the note', async () => {
    const taskId = await task();
    const run = await activeRun(taskId);
    await add(run, 'report.md', '# One');
    await end(run.id);
    const { id } = await newest(taskId, 'report.md');
    const sent = await decide(id, { decision: 'request_changes', note: 'Add the costs' });
    expect(sent).toMatchObject({ state: 'changes_requested', sentTo: 'run' });
    const next = (await runs(taskId)).at(-1);
    expect(next.id).toBe(sent.runId);
    expect(next.prompt).toContain('"report.md" (version 1)');
    expect(next.prompt).toContain('Add the costs');
    expect(next.input).toMatchObject({ worktree: '/wt/d' });
    expect(await newest(taskId, 'report.md')).toMatchObject({
      state: 'changes_requested',
      note: 'Add the costs',
    });
    // The continuation is live now, so a second note does not start a run beside it.
    expect(await decide(id, { decision: 'request_changes', note: 'And a chart' })).toMatchObject({
      sentTo: 'comment',
      reason: 'A run is still working on this',
    });
  });

  it('comments on the task when the agent has no session', async () => {
    const taskId = await task();
    const run = await activeRun(taskId, 'openrouter');
    await add(run, 'post.md', 'Hi');
    await end(run.id, null);
    const { id } = await newest(taskId, 'post.md');
    expect(await decide(id, { decision: 'request_changes', note: 'Warmer' })).toMatchObject({
      sentTo: 'comment',
    });
    const [comment] = await sql`SELECT body FROM task_comments WHERE task_id=${taskId}`;
    expect(comment.body).toContain('**post.md** (version 1)');
    expect(comment.body).toContain('Warmer');
    expect(await runs(taskId)).toHaveLength(1);
  });

  it('holds the step until every file is approved, then goes on; approving is not done', async () => {
    const { taskId, run } = await flow();
    await add(run, 'a.md', 'A');
    await add(run, 'b.md', 'B');
    await end(run.id);
    await workflows.workflowTick();
    expect(await instance(taskId)).toMatchObject({ status: 'waiting', reason: 'deliverables' });
    const item = await card(taskId);
    expect(item.request).toMatchObject({
      action: 'deliverables',
      title: 'Review 2 deliverables from Write',
    });
    expect(item.request.deliverables.map((d: any) => d.name)).toEqual(['a.md', 'b.md']);
    await expect(service.resolveApproval(item.id, 'allow')).rejects.toThrow(/Approve each/);
    await decide((await newest(taskId, 'a.md')).id, { decision: 'approve' });
    await workflows.workflowTick();
    expect((await instance(taskId)).status).toBe('waiting');
    expect((await files(taskId)).workflowOpen).toBe(true);
    await decide((await newest(taskId, 'b.md')).id, { decision: 'approve' });
    expect(await card(taskId)).toBeUndefined();
    await workflows.workflowTick();
    const all = await runs(taskId);
    expect(all.map((r: any) => r.step)).toEqual(['Write', 'Publish']);
    expect((await instance(taskId)).status).toBe('running');
  });

  it('passes at once without files, and holds the last step before the task is done', async () => {
    const none = await flow();
    await end(none.run.id);
    await workflows.workflowTick();
    expect((await runs(none.taskId)).at(-1).step).toBe('Publish');

    const last = await flow(true);
    await add(last.run, 'a.md', 'A');
    await end(last.run.id);
    await workflows.workflowTick();
    expect((await instance(last.taskId)).status).toBe('waiting');
    await decide((await newest(last.taskId, 'a.md')).id, { decision: 'approve' });
    await workflows.workflowTick();
    expect((await instance(last.taskId)).status).toBe('done');
    expect((await sql`SELECT status FROM tasks WHERE id=${last.taskId}`)[0].status).toBe('done');
  });

  it('sends changes to the held step, which waits again on the new version', async () => {
    const { taskId, run } = await flow();
    await add(run, 'a.md', 'A');
    await end(run.id);
    await workflows.workflowTick();
    const sent = await decide((await newest(taskId, 'a.md')).id, {
      decision: 'request_changes',
      note: 'Longer',
    });
    expect(sent.sentTo).toBe('run');
    expect(await instance(taskId)).toMatchObject({ status: 'running', current_run_id: sent.runId });
    expect(await card(taskId)).toBeUndefined();
    const next = { id: sent.runId, token: await mint(sent.runId) };
    expect((await add(next, 'a.md', 'A, longer')).body.version).toBe(2);
    await end(next.id);
    await workflows.workflowTick();
    expect((await instance(taskId)).reason).toBe('deliverables');
    await decide((await newest(taskId, 'a.md')).id, { decision: 'approve' });
    await workflows.workflowTick();
    expect((await runs(taskId)).at(-1).step).toBe('Publish');
  });

  it('runs the step again after changes its session could not take', async () => {
    const { taskId, run } = await flow();
    await add(run, 'a.md', 'A');
    await end(run.id, null);
    await workflows.workflowTick();
    const sent = await decide((await newest(taskId, 'a.md')).id, {
      decision: 'request_changes',
      note: 'Longer',
    });
    expect(sent.sentTo).toBe('comment');
    await service.resolveApproval((await card(taskId)).id, 'allow');
    const again = (await runs(taskId)).at(-1);
    expect(again.step).toBe('Write');
    expect(again.prompt).toContain('changes to the deliverables');
    expect((await instance(taskId)).current_run_id).toBe(again.id);
  });

  it('stops the workflow from the card', async () => {
    const { taskId, run } = await flow();
    await add(run, 'a.md', 'A');
    await end(run.id);
    await workflows.workflowTick();
    await service.resolveApproval((await card(taskId)).id, 'deny');
    expect((await instance(taskId)).status).toBe('cancelled');
    expect((await files(taskId)).workflowOpen).toBe(false);
  });

  it('continues only the branch that made the file on a parallel step', async () => {
    const [w] = await sql`INSERT INTO workflows(name,project_id,enabled)
      VALUES(${'Par ' + randomUUID()},${projectId},true) RETURNING id`;
    const branches = ['Text', 'Image'].map((name) => ({
      name,
      targetKind: 'role',
      target: role,
      promptTemplate: `Make ${name}`,
    }));
    const transition = { on_complete: { end: true }, review_if: ['deliverables'] };
    const [step] =
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition,branches)
      VALUES(${w.id},0,'Make','parallel','','',${sql.json(transition)},${sql.json(branches)}) RETURNING id`;
    const taskId = await task();
    await workflows.startInstance(w.id, taskId);
    const made = await sql`SELECT branch, run_id AS id FROM workflow_branch_runs
      WHERE step_id=${step.id} ORDER BY position`;
    for (const b of made) {
      await add({ id: b.id, token: await mint(b.id) }, `${b.branch}.md`, b.branch);
      await end(b.id);
    }
    await workflows.workflowTick();
    expect((await card(taskId)).request.title).toBe('Review 2 deliverables from Make');
    const sent = await decide((await newest(taskId, 'Image.md')).id, {
      decision: 'request_changes',
      note: 'Bigger',
    });
    expect(sent.sentTo).toBe('run');
    const now = await sql`SELECT run_id AS id FROM workflow_branch_runs
      WHERE step_id=${step.id} ORDER BY position`;
    expect(now.map((x: any) => x.id)).toEqual([made[0].id, sent.runId]);
    expect(await card(taskId)).toBeUndefined();
    await add({ id: sent.runId, token: await mint(sent.runId) }, 'Image.md', 'bigger');
    await end(sent.runId);
    await workflows.workflowTick();
    for (const name of ['Text.md', 'Image.md'])
      await decide((await newest(taskId, name)).id, { decision: 'approve' });
    await workflows.workflowTick();
    expect((await instance(taskId)).status).toBe('done');
  });
});
