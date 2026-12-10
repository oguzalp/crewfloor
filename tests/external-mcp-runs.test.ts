import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mcpTestsEnabled, startMcpApi } from './fixtures/mcp-api';

/** Workflow, cancel and approval tools of the external MCP endpoint (#177, slice b). */
describe.skipIf(!mcpTestsEnabled)('External MCP run tools on PostgreSQL (#177)', () => {
  let api: Awaited<ReturnType<typeof startMcpApi>>;
  let sql: any, client: any, tokenId: string;
  const tag = randomUUID().slice(0, 8);
  const role = `Reviewer ${tag}`;
  const ids = { project: '', agent: '', workflow: '', task: '', other: '' };
  const call = (name: string, args: object = {}) => api.call(client, name, args);
  const count = async (query: any) => Number((await query)[0].n);
  const post = (path: string, body: object) =>
    fetch(`${api.base}/api/v1${path}`, {
      method: 'POST',
      headers: { ...api.session, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const run = async (status: string) =>
    (
      await sql`INSERT INTO runs(project_id,provider,prompt,status,input,agent_id)
        VALUES(${ids.project},'claude','x',${status},'{}',${ids.agent}) RETURNING id`
    )[0].id as string;

  beforeAll(async () => {
    api = await startMcpApi();
    sql = api.sql;
    [{ id: ids.project }] =
      await sql`INSERT INTO projects(name,path) VALUES(${'R ' + tag},${'/tmp/r-' + tag}) RETURNING id`;
    const permissions = {
      read: 'allow',
      write: 'allow',
      bash: 'ask',
      push: 'deny',
      merge: 'deny',
      external: 'ask',
    };
    [{ id: ids.agent }] =
      await sql`INSERT INTO agents(name,role,runtime,permissions) VALUES(${'Rex ' + tag},${role},'claude',${sql.json(permissions)}) RETURNING id`;
    [{ id: ids.task }] =
      await sql`INSERT INTO tasks(title) VALUES(${'Review ' + tag}) RETURNING id`;
    [{ id: ids.other }] =
      await sql`INSERT INTO tasks(title) VALUES(${'Other ' + tag}) RETURNING id`;
    const step = {
      name: 'Review',
      targetKind: 'role',
      target: role,
      promptTemplate: 'Review it',
      transition: { on_complete: { end: true } },
    };
    const created = await post('/workflows', {
      name: `Flow ${tag}`,
      projectId: ids.project,
      steps: [step],
    });
    ids.workflow = (await created.json()).id;
    expect((await post(`/workflows/${ids.workflow}/enable`, {})).status).toBe(200);
    const token = await api.createToken({ name: 'Runner bot' });
    tokenId = token.id;
    client = await api.connect(token.token, 'legacy');
  });
  afterAll(async () => {
    await client?.close();
    await api?.stop();
  });

  it('start_workflow uses request_id as the instance id; repeats return it, another task is refused', async () => {
    const request_id = randomUUID();
    const args = { workflow_id: ids.workflow, task_id: ids.task, request_id };
    const [a, b] = await Promise.all([call('start_workflow', args), call('start_workflow', args)]);
    expect(a.value).toMatchObject({ instance_id: request_id, status: 'running' });
    expect(b.value).toEqual(a.value);
    expect((await call('start_workflow', args)).value).toEqual(a.value);
    const other = await call('start_workflow', { ...args, task_id: ids.other });
    expect(other.value.error).toMatch(/request_id was already used/);
    expect(
      await count(sql`SELECT count(*) n FROM workflow_instances WHERE workflow_id=${ids.workflow}`),
    ).toBe(1);
    const [audit] = await sql`SELECT run_id FROM events WHERE source_id=${'mcp:' + request_id}`;
    expect(audit.run_id).toBe(a.value.run_id);
  });

  it('cancel_run cancels once; repeating it changes nothing', async () => {
    const queued = await run('queued');
    expect((await call('cancel_run', { run_id: queued })).value).toEqual({
      run_id: queued,
      outcome: 'cancelled',
    });
    expect((await call('cancel_run', { run_id: queued })).value.outcome).toBe('finished');
    const running = await run('running');
    for (let i = 0; i < 2; i++)
      expect((await call('cancel_run', { run_id: running })).value.outcome).toBe('signalled');
    expect(
      await count(sql`SELECT count(*) n FROM commands WHERE run_id=${running} AND type='cancel'`),
    ).toBe(1);
    const audits =
      await sql`SELECT run_id FROM events WHERE type='external' AND data->>'tokenId'=${tokenId} AND data->>'tool'='cancel_run'`;
    // No ORDER BY: only how often each run was audited matters.
    expect(audits.map((e: any) => e.run_id).sort()).toEqual(
      [queued, queued, running, running].sort(),
    );
  });

  it('decide_approval needs approvals:decide, decides once and never allows for good', async () => {
    expect((await client.listTools()).tools.map((t: any) => t.name)).not.toContain(
      'decide_approval',
    );
    const decider = await api.createToken({ name: 'Decider', scopes: ['approvals:decide'] });
    const own = await api.connect(decider.token, { pin: '2026-07-28' });
    expect((await own.listTools()).tools.map((t) => t.name)).toEqual(['decide_approval']);

    const runId = await run('waiting_approval');
    const approval = randomUUID();
    await sql`INSERT INTO approvals(id,run_id,request) VALUES(${approval},${runId},${sql.json({ toolName: 'Bash', input: { command: 'pnpm test' } })})`;
    const decide = (decision: string, extra = {}) =>
      api.call(own, 'decide_approval', { approval_id: approval, decision, ...extra });
    expect((await decide('allow', { always: true })).value).toEqual({
      approval_id: approval,
      decision: 'allow',
      run_id: runId,
    });
    expect((await decide('allow')).isError).toBe(false);
    expect((await decide('deny')).value.error).toBe('Approval already resolved');
    expect(
      await count(sql`SELECT count(*) n FROM commands WHERE run_id=${runId} AND type='approval'`),
    ).toBe(1);
    const [resolved] = await sql`SELECT data FROM events WHERE source_id=${'approval:' + approval}`;
    expect(resolved.data.remembered).toEqual([]);
    const [agent] = await sql`SELECT permissions FROM agents WHERE id=${ids.agent}`;
    expect(agent.permissions.bash).toBe('ask');
    expect((await decide('allow', { approval_id: randomUUID() })).value.error).toBe(
      'Approval not found',
    );
    await own.close();
  });

  it('the MCP registry refuses this API /mcp as a server', async () => {
    const { port } = new URL(api.base);
    for (const url of [`http://localhost:${port}/mcp`, `http://127.0.0.1:${port}/MCP/`]) {
      const res = await post('/mcp-servers', { name: `self-${tag}`, transport: 'http', url });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/own \/mcp endpoint/);
    }
    const elsewhere = await post('/mcp-servers', {
      name: `other-${tag}`,
      transport: 'http',
      url: `http://localhost:${Number(port) + 1}/mcp`,
    });
    expect(elsewhere.status).toBe(201);
    const { id } = await elsewhere.json();
    const patch = await fetch(`${api.base}/api/v1/mcp-servers/${id}`, {
      method: 'PATCH',
      headers: { ...api.session, 'content-type': 'application/json' },
      body: JSON.stringify({ url: `http://[::1]:${port}/mcp` }),
    });
    expect(patch.status).toBe(400);
    await fetch(`${api.base}/api/v1/mcp-servers/${id}`, {
      method: 'DELETE',
      headers: api.session,
    });
  });
});
