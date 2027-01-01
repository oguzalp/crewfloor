import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like the other integration tests: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

const PR = 'https://github.com/acme/app/pull/12';
const OPENED = `Opened a pull request from crewfloor/x into main: ${PR}`;

describe.skipIf(!enabled)('A step that opens the pull request (#279)', () => {
  let sql: any, workflows: any, service: any, approvals: any, connection: string;
  const project = randomUUID();
  const role = 'Dev ' + randomUUID().slice(0, 6);
  const end = { end: true };
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const report = (success: object, extra: object = {}) => ({
    on_outcome: { success, failed: end },
    ...extra,
  });

  type Step = [name: string, kind: string, transition: object, prompt?: string];
  const start = async (steps: Step[]) => {
    await sql`UPDATE workflows SET enabled=false`;
    const [w] = await sql`INSERT INTO workflows(name,project_id,enabled)
      VALUES(${'Open ' + randomUUID()},${project},true) RETURNING id`;
    for (const [i, [name, kind, transition, prompt = 'Work']] of steps.entries())
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition)
        VALUES(${w.id},${i},${name},${kind},${kind === 'role' ? role : 'x'},${kind === 'role' ? prompt : ''},${sql.json(transition)})`;
    const [local] = await sql`SELECT id FROM task_sources WHERE kind='local' LIMIT 1`;
    const [task] = await sql`INSERT INTO tasks(title,description,source_id)
      VALUES('Fix login','It breaks',${local.id}) RETURNING id`;
    const inst = await workflows.startInstance(w.id, task.id);
    return { taskId: task.id as string, instanceId: inst.id as string };
  };
  const last = async (taskId: string) =>
    (await sql`SELECT * FROM runs WHERE task_id=${taskId} ORDER BY created_at DESC LIMIT 1`)[0];
  const finish = async (taskId: string, text: string, status: object = { status: 'completed' }) => {
    const run = await last(taskId);
    const events = [
      ['status', { status: 'running' }],
      ['message', { text }],
      ['status', { worktree: '/wt/open', ...status }],
    ] as const;
    for (const [i, [type, data]] of events.entries())
      await service.ingest({
        id: randomUUID(),
        runId: run.id,
        sourceId: `test:${run.id}`,
        sequence: i + 1,
        type,
        data,
        at: new Date().toISOString(),
      });
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${run.id}`;
    await workflows.workflowTick();
    return last(taskId);
  };
  const commands = (runId: string) => sql`SELECT type, payload FROM commands WHERE run_id=${runId}`;
  const OPEN: Step = ['Open', 'open_pr', { on_complete: { step: 'Next' } }];

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    workflows = await import('../apps/api/src/workflows');
    service = await import('../apps/api/src/service');
    approvals = await import('../apps/api/src/workflow-approvals');
    connection = 'Host ' + randomUUID();
    const [c] = await sql`INSERT INTO connections(name,kind,credential_ref)
      VALUES(${connection},'github_token','OPEN_TOKEN') RETURNING id`;
    await sql`INSERT INTO projects(id,name,path,code_host_connection_id)
      VALUES(${project},'open',${'/test/' + project},${c.id})`;
    await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs)
      VALUES(${'Ada ' + randomUUID().slice(0, 4)},${role},'claude',${sql.json(permissions)},8)`;
  });
  afterAll(async () => {
    // The 0109 down file refuses to run over open_pr steps.
    await sql`DELETE FROM workflow_instances WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id=${project})`;
    await sql`DELETE FROM workflows WHERE project_id=${project}`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('hands the work to the runner, and its link and hand-off to the next step', async () => {
    const { taskId } = await start([
      ['Develop', 'role', report({ step: 'Open' })],
      OPEN,
      ['Next', 'role', { on_complete: end }, 'Review:\n{{handoff}}'],
    ]);
    const open = await finish(
      taskId,
      'Fixed the login, see https://github.com/o/r/pull/1\nSTATUS: success',
    );
    expect(open).toMatchObject({ status: 'running', agent_id: null, outcome: 'success' });
    const [command] = await commands(open.id);
    expect(command).toMatchObject({
      type: 'open-pull',
      payload: {
        runId: open.id,
        worktree: '/wt/open',
        title: 'Fix login',
        connection: { name: connection, kind: 'github_token' },
      },
    });
    expect(command.payload.body).toMatch(/^Fixed the login[\s\S]*_Opened by Crewfloor_$/);
    await workflows.workflowTick();
    expect(await commands(open.id)).toHaveLength(1);

    const next = await finish(taskId, OPENED);
    expect(next.prompt).toContain(PR);
    expect(next.prompt).toContain('Fixed the login');
  });

  it('lets a merge step right after it see the result, and merge this pull request', async () => {
    const { taskId } = await start([
      ['Develop', 'role', report({ step: 'Open' })],
      OPEN,
      ['Next', 'merge_gate', { on_complete: end }],
    ]);
    await finish(taskId, 'Like https://github.com/acme/app/pull/3\nSTATUS: success');
    const merge = await finish(taskId, OPENED);
    expect(merge.status).toBe('running');
    const [command] = await commands(merge.id);
    expect(command).toMatchObject({ type: 'merge-pr', payload: { number: 12 } });
  });

  it('prefers its pull request over a link a later reviewer wrote', async () => {
    const { taskId } = await start([
      ['Develop', 'role', report({ step: 'Open' })],
      OPEN,
      ['Next', 'role', report({ step: 'Merge' })],
      ['Merge', 'merge_gate', { on_complete: end }],
    ]);
    await finish(taskId, 'Done\nSTATUS: success');
    await finish(taskId, OPENED);
    const merge = await finish(
      taskId,
      'Same as https://github.com/acme/app/pull/3\nSTATUS: success',
    );
    const [command] = await commands(merge.id);
    expect(command.payload.number).toBe(12);
  });

  it('stops with a card on failure, and tries again with the same text', async () => {
    const { taskId, instanceId } = await start([
      ['Develop', 'role', report({ step: 'Open' })],
      OPEN,
      ['Next', 'role', { on_complete: end }],
    ]);
    const open = await finish(taskId, 'Fixed it\nSTATUS: success');
    const failure = { status: 'failed', error: 'Could not push' };
    expect((await finish(taskId, 'x', failure)).id).toBe(open.id);
    const [card] = await sql`SELECT id, request FROM approvals
      WHERE run_id=${open.id} AND decision IS NULL`;
    expect(card.request).toMatchObject({ action: 'step_failed', error: 'Could not push' });
    await approvals.resolveWorkflowApproval(card.id, 'allow');
    const again = await last(taskId);
    expect(again.id).not.toBe(open.id);
    const [first] = await commands(open.id);
    const [second] = await commands(again.id);
    expect(second.payload).toEqual({ ...first.payload, runId: again.id });
    const [inst] = await sql`SELECT current_run_id FROM workflow_instances WHERE id=${instanceId}`;
    expect(inst.current_run_id).toBe(again.id);
  });

  it('waits for a person when the work reported warnings, then starts once', async () => {
    const { taskId } = await start([
      ['Develop', 'role', report({ step: 'Open' }, { review_if: ['warnings'] })],
      OPEN,
      ['Next', 'role', { on_complete: end }],
    ]);
    const open = await finish(taskId, 'Warnings:\n- slow query\n\nSTATUS: success');
    expect(open).toMatchObject({ status: 'queued', reason: 'confirm' });
    expect(await commands(open.id)).toHaveLength(0);
    const [card] = await sql`SELECT id FROM approvals WHERE run_id=${open.id}`;
    await approvals.resolveWorkflowApproval(card.id, 'allow');
    expect(await commands(open.id)).toHaveLength(1);
    expect((await last(taskId)).status).toBe('running');
  });
});
