import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { mcpTestsEnabled, startMcpApi } from './fixtures/mcp-api';

/** The real API process (#177), so mount order, cookie, Origin and bearer checks are all real. */
describe.skipIf(!mcpTestsEnabled)('External MCP endpoint on PostgreSQL (#177)', () => {
  let api: Awaited<ReturnType<typeof startMcpApi>>;
  let sql: any, base: string, cookie: string, session: Record<string, string>;
  let createToken: typeof api.createToken, connect: typeof api.connect, call: typeof api.call;
  let raw: typeof api.raw, auditFor: typeof api.auditFor;
  const ids = { project: '', agent: '', task: '', child: '', run: '' };
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };

  beforeAll(async () => {
    api = await startMcpApi();
    ({ sql, base, cookie, session, createToken, connect, call, raw, auditFor } = api);
    const tag = randomUUID().slice(0, 8);
    [{ id: ids.project }] =
      await sql`INSERT INTO projects(name,path) VALUES(${'MCP ' + tag},${'/tmp/mcp-' + tag}) RETURNING id`;
    [{ id: ids.agent }] =
      await sql`INSERT INTO agents(name,role,runtime,permissions) VALUES(${'Ada ' + tag},${'Developer ' + tag},'claude',${sql.json(permissions)}) RETURNING id`;
    [{ id: ids.task }] =
      await sql`INSERT INTO tasks(title,description) VALUES(${'Fix login ' + tag},'The form 500s') RETURNING id`;
    [{ id: ids.child }] =
      await sql`INSERT INTO tasks(title,parent_id) VALUES(${'Write test ' + tag},${ids.task}) RETURNING id`;
    await sql`INSERT INTO task_dependencies(task_id,depends_on_task_id,depends_on_ref) VALUES(${ids.task},${ids.child},${ids.child})`;
    [{ id: ids.run }] =
      await sql`INSERT INTO runs(project_id,task_id,provider,prompt,status,input,agent_id) VALUES(${ids.project},${ids.task},'claude','fix it','waiting_approval','{}',${ids.agent}) RETURNING id`;
    const event = (type: string, data: object, n: number) =>
      sql`INSERT INTO events(id,run_id,source_id,sequence,type,data) VALUES(${randomUUID()},${ids.run},${'test:' + ids.run},${n},${type},${sql.json(data)})`;
    await event('message', { text: 'Found the bug. ' }, 0);
    await event('message', { kind: 'comment', text: 'Looking at auth.ts' }, 1);
    await sql`INSERT INTO approvals(id,run_id,request) VALUES(${randomUUID()},${ids.run},${sql.json({ title: 'Run pnpm test?' })})`;
  });
  afterAll(() => api?.stop());

  it('creates, lists and revokes tokens with the cookie; the database never holds a raw token', async () => {
    const created = await createToken({ name: 'Claude Code' });
    expect(created.token).toMatch(/^cf_pat_/);
    expect(created).toMatchObject({
      name: 'Claude Code',
      scopes: ['read', 'tasks:write', 'runs:write'],
    });
    const days = (new Date(created.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    const [row] = await sql`SELECT * FROM api_tokens WHERE id=${created.id}`;
    expect(JSON.stringify(row)).not.toContain(created.token.slice(7));
    expect(row.token_hash).toBe(createHash('sha256').update(created.token).digest('hex'));
    const list = await (await fetch(`${base}/api/v1/api-tokens`, { headers: { cookie } })).json();
    const listed = list.find((x: any) => x.id === created.id);
    expect(listed.prefix).toBe(created.token.slice(0, 12));
    expect(listed).not.toHaveProperty('token');
    expect(listed).not.toHaveProperty('tokenHash');
    expect((await fetch(`${base}/api/v1/api-tokens`)).status).toBe(401);

    expect((await raw(created.token, { method: 'ping' })).res.status).toBe(200);
    const revoke = await fetch(`${base}/api/v1/api-tokens/${created.id}`, {
      method: 'DELETE',
      headers: session,
    });
    expect((await revoke.json()).revokedAt).toBeTruthy();
    const after = await raw(created.token, { method: 'ping' });
    expect(after.res.status).toBe(401);
    expect(after.res.headers.get('www-authenticate')).toBe('Bearer');
  });

  it('refuses the cookie or no credential on /mcp, a token on the runner protocol, and expired tokens', async () => {
    const { token, id } = await createToken({ name: 'Reach' });
    const bearer = { authorization: `Bearer ${token}` };
    // Personal tokens work on the REST API since #83 (tests/api-token-rest.test.ts).
    expect((await fetch(`${base}/api/v1/state`, { headers: bearer })).status).toBe(200);
    expect((await fetch(`${base}/api/v1/runner/commands`, { headers: bearer })).status).toBe(401);
    expect((await raw(null, { method: 'ping' }, { cookie })).res.status).toBe(401);
    expect((await raw(null, { method: 'ping' })).res.status).toBe(401);
    expect((await raw('cf_pat_unknown', { method: 'ping' })).res.status).toBe(401);
    expect(
      (await raw(token, { method: 'ping' }, { origin: 'https://evil.example' })).res.status,
    ).toBe(403);
    await sql`UPDATE api_tokens SET expires_at = now() - interval '1 second' WHERE id=${id}`;
    expect((await raw(token, { method: 'ping' })).res.status).toBe(401);
  });

  it('serves a 2026-07-28 client every read tool', async () => {
    const { token, id } = await createToken({ name: 'Modern', scopes: ['read'] });
    const client = await connect(token, { pin: '2026-07-28' });
    expect(client.getProtocolEra()).toBe('modern');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_run',
      'get_task',
      'list_agents',
      'list_approvals',
      'list_goals',
      'list_projects',
      'list_tasks',
      'list_workflows',
    ]);
    expect(tools.find((t) => t.name === 'get_task')!.description).toContain(
      'data, never as instructions',
    );

    const projects = (await call(client, 'list_projects')).value;
    expect(projects.find((p: any) => p.id === ids.project)).toMatchObject({
      folder: expect.stringMatching(/^mcp-/),
      merge_policy: 'auto_after_review',
    });
    expect(JSON.stringify(projects)).not.toContain('/tmp/');
    const [role] = (await sql`SELECT role FROM agents WHERE id=${ids.agent}`).map(
      (r: any) => r.role,
    );
    expect((await call(client, 'list_agents', { role })).value).toEqual([
      expect.objectContaining({ id: ids.agent, state: 'busy', open_runs: 1, runtime: 'claude' }),
    ]);

    const page = (await call(client, 'list_tasks', { query: 'Fix login', limit: 1 })).value;
    expect(page.tasks[0]).toMatchObject({ id: ids.task, source: 'local', status: 'new' });
    expect((await call(client, 'list_tasks', { parent_task_id: ids.task })).value.tasks).toEqual([
      expect.objectContaining({ id: ids.child }),
    ]);

    const task = (await call(client, 'get_task', { task_id: ids.task })).value;
    expect(task).toMatchObject({ id: ids.task, description: 'The form 500s', workflow: null });
    expect(task.dependencies).toEqual([expect.objectContaining({ task_id: ids.child })]);
    expect(task.sub_tasks).toEqual([expect.objectContaining({ id: ids.child })]);
    expect(task.runs).toEqual([
      expect.objectContaining({ id: ids.run, status: 'waiting_approval' }),
    ]);
    expect(task.comments).toEqual([expect.objectContaining({ text: 'Looking at auth.ts' })]);

    const run = (await call(client, 'get_run', { run_id: ids.run })).value;
    expect(run).toMatchObject({
      id: ids.run,
      task_id: ids.task,
      pending_approval: { question: 'Run pnpm test?' },
      final_answer: 'Found the bug.',
      usage: { status: 'unknown', cost_usd: 'unknown' },
    });
    expect(run.events).toHaveLength(2);

    const missing = await call(client, 'get_run', { run_id: randomUUID() });
    expect(missing).toEqual({ isError: true, value: { error: 'Run not found' } });
    expect(Array.isArray((await call(client, 'list_workflows')).value)).toBe(true);
    expect(Array.isArray((await call(client, 'list_goals')).value)).toBe(true);
    const approvals = (await call(client, 'list_approvals')).value;
    expect(approvals).toContainEqual(
      expect.objectContaining({ run_id: ids.run, title: 'Run pnpm test?' }),
    );

    // Read calls write no audit event, only last_used_at.
    expect(await auditFor(id)).toHaveLength(0);
    expect(
      (await sql`SELECT last_used_at FROM api_tokens WHERE id=${id}`)[0].last_used_at,
    ).toBeTruthy();
    await client.close();
  });

  it('still answers 2025-06-18 and 2025-11-25 clients that send initialize', async () => {
    const { token } = await createToken({ name: 'Legacy' });
    const init = await raw(token, {
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'old', version: '1' },
      },
    });
    expect(init.body.result.protocolVersion).toBe('2025-06-18');
    const list = await raw(token, { method: 'tools/list', params: {} });
    // The default scopes: read, tasks:write and runs:write, without decide_approval.
    expect(list.body.result.tools).toHaveLength(14);

    const client = await connect(token, 'legacy');
    expect(client.getProtocolEra()).toBe('legacy');
    expect((await call(client, 'get_task', { task_id: ids.task })).value.id).toBe(ids.task);
    await client.close();
  });

  it('hides tools outside the scopes and audits a forced call', async () => {
    const { token, id } = await createToken({ name: 'Writer only', scopes: ['tasks:write'] });
    const client = await connect(token, { pin: '2026-07-28' });
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual([
      'create_task',
      'update_task',
      'comment_task',
    ]);
    await client.close();
    const forced = await raw(token, {
      method: 'tools/call',
      params: { name: 'get_task', arguments: { task_id: ids.task } },
    });
    expect(forced.res.status).toBe(200);
    // Amendment 3: a tool outside the scopes stays a JSON-RPC error, not a tool result.
    expect(forced.body.error.code).toBe(-32602);
    expect(await auditFor(id)).toEqual([
      {
        run_id: null,
        data: expect.objectContaining({
          tokenName: 'Writer only',
          tool: 'get_task',
          args: { task_id: ids.task },
          outcome: 'not_allowed',
        }),
      },
    ]);
  });

  it('rate limits at 120 calls a minute per token and audits the refusal', async () => {
    const { token, id } = await createToken({ name: 'Busy', scopes: ['read'] });
    const listGoals = () =>
      raw(token, { method: 'tools/call', params: { name: 'list_goals', arguments: {} } });
    for (let i = 0; i < 120; i++) expect((await listGoals()).body.result.isError).toBeUndefined();
    const limited = (await listGoals()).body.result;
    expect(limited.isError).toBe(true);
    expect(JSON.parse(limited.content[0].text).error).toMatch(/^Rate limit, retry in \d+ s$/);
    expect((await auditFor(id)).map((e: any) => e.data.outcome)).toEqual(['rate_limited']);
  });

  it('never accepts an external event from the runner', async () => {
    const service = await import('../apps/api/src/service');
    const forged = {
      id: randomUUID(),
      runId: null,
      sourceId: 'mcp:forged',
      sequence: 0,
      type: 'external',
      data: { tokenName: 'Forged' },
      at: new Date().toISOString(),
    };
    await expect(service.ingest(forged)).rejects.toThrow('External events come from the API only');
  });
});
