import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like the other integration tests: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('A merge step that sends work back, on PostgreSQL (#178)', () => {
  let sql: any, workflows: any, service: any, projectId: string, sourceId: string, role: string;
  const PR = 'https://github.com/acme/app/pull/12';
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };

  /** Develop → Merge, with or without the way back; the task comes from `source`. */
  const start = async (
    options: { back?: boolean; loops?: number; prompt?: string; local?: boolean } = {},
  ) => {
    const { back = true, loops = 2, prompt = 'Fix {{task.title}}' } = options;
    const [w] = await sql`INSERT INTO workflows(name,project_id,enabled,loop_limit)
      VALUES(${'Back ' + randomUUID()},${projectId},true,${loops}) RETURNING id`;
    const merge = {
      on_complete: { end: true },
      ...(back ? { on_needs_work: { back: 'Develop' } } : {}),
    };
    await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES
      (${w.id},0,'Develop','role',${role},${prompt},${sql.json({ on_complete: { step: 'Merge' } })}),
      (${w.id},1,'Merge','merge_gate','merge','',${sql.json(merge)})`;
    const [local] = await sql`SELECT id FROM task_sources WHERE kind='local' LIMIT 1`;
    const [t] = await sql`INSERT INTO tasks(title,description,source_id)
      VALUES('login','500',${options.local ? local.id : sourceId}) RETURNING id`;
    const inst = await workflows.startInstance(w.id, t.id);
    return { taskId: t.id as string, instanceId: inst.id as string };
  };
  let sequence = 0;
  const event = (runId: string, type: string, data: object) =>
    service.ingest({
      id: randomUUID(),
      runId,
      sourceId: `test:${runId}`,
      sequence: ++sequence,
      type,
      data,
      at: new Date().toISOString(),
    });
  const instance = async (id: string) =>
    (await sql`SELECT * FROM workflow_instances WHERE id=${id}`)[0];
  const current = async (id: string) =>
    (
      await sql`SELECT r.* FROM runs r JOIN workflow_instances i ON i.current_run_id=r.id
      WHERE i.id=${id}`
    )[0];
  const tick = async (runId: string) => {
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
    await workflows.workflowTick();
  };
  const develop = async (instanceId: string, link = PR) => {
    const run = await current(instanceId);
    await event(run.id, 'status', { status: 'running' });
    await event(run.id, 'message', { text: `Pushed to ${link}.` });
    await event(run.id, 'status', { status: 'completed', worktree: '/wt/back' });
    await tick(run.id);
    return run;
  };
  const comment = (id: string) => ({
    id,
    kind: 'comment',
    author: 'ada',
    body: 'Rename this',
    path: 'src/a.ts',
    line: 3,
    url: null,
    at: '2026-12-24T10:00:00Z',
  });
  const feedback = (patch = {}) => ({
    url: PR,
    checks: [{ name: 'test', url: null, summary: null, log: '1 failed' }],
    comments: [],
    omitted: 0,
    conflict: false,
    missing: [],
    sentBack: false,
    ...patch,
  });
  /** What the runner reports for a merge run that needs work. */
  const refuse = async (instanceId: string, found = feedback()) => {
    const run = await current(instanceId);
    await event(run.id, 'artifact', { kind: 'merge_feedback', feedback: found });
    await event(run.id, 'status', { status: 'failed', error: 'The pull request needs work' });
    await tick(run.id);
    return run;
  };
  const commands = (runId: string) => sql`SELECT * FROM commands WHERE run_id=${runId}`;
  const card = async (runId: string) =>
    (await sql`SELECT * FROM approvals WHERE run_id=${runId} AND decision IS NULL`)[0];
  const sendBack = (id: string) =>
    service.resolveApproval(id, 'deny', false, false, undefined, null, true);

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    workflows = await import('../apps/api/src/workflows');
    service = await import('../apps/api/src/service');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path,review_bots)
      VALUES(${projectId},'back',${'/test/' + projectId},${['rabbit']})`;
    [{ id: sourceId }] = await sql`INSERT INTO task_sources(name,kind,config,next_sync_at)
      VALUES(${'Back src ' + randomUUID()},'github',
        ${sql.json({ owner: 'acme', repo: 'app', labels: ['crew'] })},'infinity') RETURNING id`;
  });
  beforeEach(async () => {
    await sql`UPDATE workflows SET enabled=false`;
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
    await sql`UPDATE projects SET merge_policy='auto_after_review' WHERE id=${projectId}`;
    role = 'Dev ' + randomUUID().slice(0, 6);
    await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs)
      VALUES(${'Ada ' + randomUUID().slice(0, 4)},${role},'claude',${sql.json(permissions)},8)`;
  });
  afterAll(async () => {
    // The 0020 and 0024 down files refuse to run over merge_gate steps.
    await sql`DELETE FROM workflow_instances WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
    await sql`DELETE FROM workflows WHERE project_id=${projectId}`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  /** Policy `human` asks before the merge; allow it so the runner gets the command. */
  const merging = async (instanceId: string) => {
    await sql`UPDATE projects SET merge_policy='human' WHERE id=${projectId}`;
    await develop(instanceId);
    const run = await current(instanceId);
    await service.resolveApproval((await card(run.id)).id, 'allow');
    return run;
  };

  it('sends the task back with the causes, then merges after the fix without counting old comments', async () => {
    const { instanceId } = await start();
    const first = await merging(instanceId);
    const [command] = await commands(first.id);
    expect(command.type).toBe('merge-pr');
    expect(command.payload.feedback).toEqual({ bots: ['rabbit'], seen: [] });

    await refuse(instanceId, feedback({ comments: [comment('C1')] }));
    expect(await instance(instanceId)).toMatchObject({
      status: 'running',
      depth: 2,
      loops: { Develop: 1 },
    });
    const fix = await current(instanceId);
    expect(fix.input.worktree).toBe('/wt/back');
    // The step's prompt has no {{handoff}}, so the causes are added.
    expect(fix.prompt).toMatch(/^Fix login/);
    expect(fix.prompt).toContain('Check "test" failed');
    expect(fix.prompt).toContain('> 1 failed');
    expect(fix.prompt).toContain('ada on src/a.ts, line 3:\n> Rename this');
    const [handoff] = await sql`SELECT data FROM events WHERE run_id=${fix.id} AND type='handoff'`;
    expect(handoff.data).toMatchObject({
      fromStep: 'Merge',
      why: 'check test failed, 1 review comment',
    });

    const second = await merging(instanceId);
    const [again] = await commands(second.id);
    expect(again.payload.feedback).toEqual({ bots: ['rabbit'], seen: ['C1'] });
    await event(second.id, 'status', { status: 'completed' });
    await tick(second.id);
    expect(await instance(instanceId)).toMatchObject({ status: 'done' });
  });

  it('puts the causes into {{handoff}} once when the prompt has it', async () => {
    const { instanceId } = await start({ prompt: 'Work.\n{{handoff}}\nThen report.' });
    await merging(instanceId);
    await refuse(instanceId);
    const { prompt } = await current(instanceId);
    expect(prompt.match(/Check "test" failed/g)).toHaveLength(1);
    expect(prompt).toMatch(/Then report\.$/);
  });

  it('stops at the loop limit with one card that names the last cause', async () => {
    const { instanceId } = await start({ loops: 1 });
    await merging(instanceId);
    await refuse(instanceId);
    await merging(instanceId);
    const last = await refuse(instanceId);
    expect(await instance(instanceId)).toMatchObject({ status: 'escalated', reason: 'loop_limit' });
    const cards =
      await sql`SELECT request FROM approvals WHERE run_id=${last.id} AND decision IS NULL`;
    expect(cards).toHaveLength(1);
    expect(cards[0].request).toMatchObject({
      title: 'Loop limit reached before Develop',
      error: 'The last pull request check: check test failed',
    });
  });

  it('a failure that is not about the pull request stops with a card and starts no round', async () => {
    const { instanceId } = await start();
    const run = await merging(instanceId);
    await event(run.id, 'status', { status: 'failed', error: 'GitHub rejected the token' });
    await tick(run.id);
    expect(await instance(instanceId)).toMatchObject({
      status: 'waiting',
      reason: 'step_failed',
      loops: {},
    });
    expect((await card(run.id)).request).toMatchObject({
      title: 'Merge failed',
      sendBackTo: 'Develop',
    });
  });

  it('without a way back nothing changes: no extra reading, no button, a card', async () => {
    const { instanceId } = await start({ back: false });
    const run = await merging(instanceId);
    expect((await commands(run.id))[0].payload.feedback).toBeNull();
    await event(run.id, 'status', { status: 'failed', error: 'Required checks are not green' });
    await tick(run.id);
    const ask = await card(run.id);
    expect(ask.request).not.toHaveProperty('sendBackTo');
    await expect(sendBack(ask.id)).rejects.toThrow('no way back');
    expect(await card(run.id)).toBeTruthy();
  });

  it('a GitLab merge request keeps the card without a way back', async () => {
    const { instanceId } = await start({ local: true });
    await sql`UPDATE projects SET merge_policy='human' WHERE id=${projectId}`;
    await develop(instanceId, 'https://gitlab.com/acme/app/-/merge_requests/3');
    const run = await current(instanceId);
    expect(run.input.merge).toMatchObject({ host: 'gitlab', feedback: null });
    expect((await card(run.id)).request).not.toHaveProperty('sendBackTo');
  });

  it('Send back on "Merge PR?" only reads the pull request, then starts one round past the limit', async () => {
    const { instanceId } = await start({ loops: 1 });
    await merging(instanceId);
    await refuse(instanceId);
    await develop(instanceId);
    const run = await current(instanceId);
    const ask = await card(run.id);
    expect(ask.request).toMatchObject({ title: 'Merge PR #12?', sendBackTo: 'Develop' });
    await sendBack(ask.id);
    await sendBack(ask.id);
    const sent = await commands(run.id);
    expect(sent.map((c: any) => c.type)).toEqual(['pr-feedback']);
    expect(sent[0].payload).toMatchObject({ number: 12, feedback: { bots: ['rabbit'], seen: [] } });

    await refuse(instanceId, feedback({ checks: [], sentBack: true }));
    const fix = await current(instanceId);
    expect(fix.prompt).toContain('was sent back by a person');
    expect(await instance(instanceId)).toMatchObject({ status: 'running', loops: { Develop: 2 } });
  });

  it('Send back on "Merge failed" uses a new run and leaves the failed one as it is', async () => {
    const { instanceId } = await start();
    const failed = await merging(instanceId);
    await event(failed.id, 'status', { status: 'failed', error: 'The head moved' });
    await tick(failed.id);
    await sendBack((await card(failed.id)).id);
    const run = await current(instanceId);
    expect(run.id).not.toBe(failed.id);
    expect((await commands(run.id)).map((c: any) => c.type)).toEqual(['pr-feedback']);
    await refuse(instanceId, feedback({ sentBack: true }));
    expect((await current(instanceId)).prompt).toContain('Check "test" failed');
  });

  it('a permission request cannot be sent back', async () => {
    const [run] = await sql`INSERT INTO runs(project_id,provider,prompt,input,status)
      VALUES(${projectId},'claude','x','{}','waiting_approval') RETURNING id`;
    const id = randomUUID();
    await sql`INSERT INTO approvals(id,run_id,request) VALUES(${id},${run.id},${sql.json({ toolName: 'Bash' })})`;
    await expect(sendBack(id)).rejects.toThrow('Only a merge step');
    await sql`DELETE FROM approvals WHERE id=${id}`;
    await sql`DELETE FROM runs WHERE id=${run.id}`;
  });
});
