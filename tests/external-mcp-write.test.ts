import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mcpTestsEnabled, startMcpApi } from './fixtures/mcp-api';

/** The write tools of the external MCP endpoint (#177, slice b) against the real API process. */
describe.skipIf(!mcpTestsEnabled)('External MCP write tools on PostgreSQL (#177)', () => {
  let api: Awaited<ReturnType<typeof startMcpApi>>;
  let sql: any, client: any, tokenId: string;
  const tag = randomUUID().slice(0, 8);
  const role = `Developer ${tag}`;
  const ids = { project: '', busy: '', idle: '', tracker: '', source: '' };
  const call = (name: string, args: object = {}) => api.call(client, name, args);
  const count = async (query: any) => Number((await query)[0].n);
  const audits = () =>
    sql`SELECT run_id, source_id, data->>'tool' AS tool, data->>'outcome' AS outcome
      FROM events WHERE type='external' AND data->>'tokenId'=${tokenId} ORDER BY cursor`;
  const agent = (name: string) =>
    sql`INSERT INTO agents(name,role,runtime,permissions) VALUES(${name},${role},'claude',${sql.json({ read: 'allow', write: 'allow', bash: 'ask', push: 'deny', merge: 'deny', external: 'ask' })}) RETURNING id`;

  beforeAll(async () => {
    api = await startMcpApi();
    sql = api.sql;
    // Two projects, so start_task must name one.
    [{ id: ids.project }] =
      await sql`INSERT INTO projects(name,path) VALUES(${'W ' + tag},${'/tmp/w-' + tag}) RETURNING id`;
    await sql`INSERT INTO projects(name,path) VALUES(${'W2 ' + tag},${'/tmp/w2-' + tag})`;
    [{ id: ids.busy }] = await agent(`Busy ${tag}`);
    [{ id: ids.idle }] = await agent(`Idle ${tag}`);
    await sql`INSERT INTO runs(project_id,provider,prompt,status,input,agent_id)
      VALUES(${ids.project},'claude','x','running','{}',${ids.busy})`;
    [{ id: ids.source }] =
      await sql`INSERT INTO task_sources(name,kind,config,next_sync_at) VALUES(${'GH ' + tag},'github',${sql.json({ owner: 'acme', repo: 'app' })},'infinity') RETURNING id`;
    [{ id: ids.tracker }] =
      await sql`INSERT INTO tasks(title,source_id,external_id,status,synced) VALUES('Tracker task',${ids.source},${tag},'new',${sql.json({ title: 'Tracker task', description: '', labels: [] })}) RETURNING id`;
    const token = await api.createToken({ name: 'Autoloop' });
    tokenId = token.id;
    client = await api.connect(token.token, { pin: '2026-07-28' });
  });
  afterAll(async () => {
    await client?.close();
    await api?.stop();
  });

  it('create_task then start_task by role; repeats and concurrent calls make nothing new', async () => {
    const dep = (await call('create_task', { title: 'Dep', request_id: randomUUID() })).value;
    const taskRequest = randomUUID();
    const args = {
      title: 'Ship it',
      description: 'Now',
      depends_on: [dep.id],
      request_id: taskRequest,
    };
    const [a, b] = await Promise.all([call('create_task', args), call('create_task', args)]);
    expect(a.value).toMatchObject({ id: taskRequest, title: 'Ship it', source: 'local' });
    expect(b.value.id).toBe(taskRequest);
    expect(a.value.dependencies).toEqual([expect.objectContaining({ task_id: dep.id })]);
    expect((await call('create_task', args)).value.id).toBe(taskRequest);

    const runRequest = randomUUID();
    const start = {
      task_id: taskRequest,
      agent_or_role: role,
      project_id: ids.project,
      request_id: runRequest,
    };
    const [r1, r2] = await Promise.all([call('start_task', start), call('start_task', start)]);
    expect(r1.value).toEqual({ run_id: runRequest, status: 'queued' });
    expect(r2.value).toEqual(r1.value);
    // The busy agent got a second run meanwhile: a repeat still names the first pick.
    await sql`INSERT INTO runs(project_id,provider,prompt,status,input,agent_id)
      VALUES(${ids.project},'claude','x','running','{}',${ids.idle})`;
    expect((await call('start_task', start)).value).toEqual(r1.value);
    const [run] = await sql`SELECT agent_id, prompt, task_id FROM runs WHERE id=${runRequest}`;
    expect(run).toEqual({ agent_id: ids.idle, prompt: 'Ship it\n\nNow', task_id: taskRequest });
    expect(await count(sql`SELECT count(*) n FROM runs WHERE task_id=${taskRequest}`)).toBe(1);
    expect(await count(sql`SELECT count(*) n FROM tasks WHERE id=${taskRequest}`)).toBe(1);

    const log = await audits();
    expect(log.filter((e: any) => e.tool === 'start_task')).toHaveLength(3);
    expect(log.find((e: any) => e.source_id === `mcp:${runRequest}`)).toMatchObject({
      run_id: runRequest,
      outcome: 'ok',
    });
  });

  it('refuses a reused request_id with other arguments or for another tool, and acts on nothing', async () => {
    const request_id = randomUUID();
    await call('create_task', { title: 'First', request_id });
    const other = await call('create_task', { title: 'Second', request_id });
    expect(other).toEqual({
      isError: true,
      value: { error: expect.stringMatching(/request_id was already used/) },
    });
    const crossTool = await call('start_task', {
      task_id: request_id,
      agent_or_role: role,
      project_id: ids.project,
      request_id,
    });
    expect(crossTool.isError).toBe(true);
    expect(await count(sql`SELECT count(*) n FROM runs WHERE id=${request_id}`)).toBe(0);

    const runRequest = randomUUID();
    const start = {
      task_id: request_id,
      agent_or_role: `Idle ${tag}`,
      project_id: ids.project,
      request_id: runRequest,
    };
    expect((await call('start_task', start)).isError).toBe(false);
    const otherAgent = await call('start_task', { ...start, agent_or_role: `Busy ${tag}` });
    expect(otherAgent.value.error).toMatch(/request_id was already used/);
    const otherPrompt = await call('start_task', { ...start, prompt: 'Something else' });
    expect(otherPrompt.isError).toBe(true);
    expect(await count(sql`SELECT count(*) n FROM runs WHERE task_id=${request_id}`)).toBe(1);

    const failures = [
      call('start_task', { ...start, project_id: undefined, request_id: randomUUID() }),
      call('create_task', { title: 'X', depends_on: [randomUUID()], request_id: randomUUID() }),
      call('create_task', { title: 'X', parent_task_id: randomUUID(), request_id: randomUUID() }),
    ];
    const [noProject, missingDep, missingParent] = await Promise.all(failures);
    expect(noProject.value.error).toMatch(/project_id is required/);
    expect(missingDep.value.error).toMatch(/not found/);
    expect(missingParent.value.error).toBe('Parent task not found');
    expect(
      await count(
        sql`SELECT count(*) n FROM tasks WHERE title='X' AND created_at > now() - interval '1 minute'`,
      ),
    ).toBe(0);
    expect(
      (await audits()).filter((e: any) => e.outcome === 'failed').length,
    ).toBeGreaterThanOrEqual(7);
  });

  it('update_task follows PATCH: edits a tracker task (#93); a repeated status change queues nothing', async () => {
    const title = await call('update_task', { task_id: ids.tracker, title: 'Mine now' });
    expect(title.value.title).toBe('Mine now');
    const outbox = () =>
      count(sql`SELECT count(*) n FROM task_outbox WHERE task_id=${ids.tracker} AND op='status'`);
    expect(
      (await call('update_task', { task_id: ids.tracker, status: 'in_progress' })).value.status,
    ).toBe('in_progress');
    expect(await outbox()).toBe(1);
    await sql`UPDATE task_outbox SET done_at=now() WHERE task_id=${ids.tracker}`;
    expect(
      (await call('update_task', { task_id: ids.tracker, status: 'in_progress' })).isError,
    ).toBe(false);
    expect(await outbox()).toBe(1);
  });

  it('update_task labels a tracker task and queues the change for its tracker (#94)', async () => {
    const done = await call('update_task', { task_id: ids.tracker, labels: ['manual'] });
    expect(done.value.labels ?? done.value.task?.labels).toBeDefined();
    const [row] =
      await sql`SELECT payload FROM task_outbox WHERE task_id=${ids.tracker} AND op='fields' AND done_at IS NULL`;
    expect(row.payload.addLabels).toEqual(['manual']);
  });

  it('comment_task queues one tracker comment, and shows a local comment in get_task', async () => {
    const request_id = randomUUID();
    const args = { task_id: ids.tracker, text: 'Started on it', request_id };
    await Promise.all([call('comment_task', args), call('comment_task', args)]);
    const rows =
      await sql`SELECT key, payload FROM task_outbox WHERE task_id=${ids.tracker} AND op='comment'`;
    expect(rows).toEqual([
      {
        key: `mcp:comment:${request_id}`,
        payload: { body: '**Autoloop** (Crewfloor): Started on it' },
      },
    ]);
    expect((await call('comment_task', { ...args, text: 'Other' })).value.error).toMatch(
      /request_id/,
    );

    const local = (await call('create_task', { title: 'Local', request_id: randomUUID() })).value;
    await call('comment_task', { task_id: local.id, text: 'Hello', request_id: randomUUID() });
    const view = (await call('get_task', { task_id: local.id })).value;
    expect(view.comments).toEqual([expect.objectContaining({ text: 'Hello', author: 'Autoloop' })]);
    expect(await count(sql`SELECT count(*) n FROM task_outbox WHERE task_id=${local.id}`)).toBe(0);
    // #94: and in the local task's own thread, shown in the drawer.
    expect(await count(sql`SELECT count(*) n FROM task_comments WHERE task_id=${local.id}`)).toBe(
      1,
    );
  });
});
