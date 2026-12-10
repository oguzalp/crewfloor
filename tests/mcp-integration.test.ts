import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
// Opt-in like integration.test.ts: uses the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('MCP registry on PostgreSQL', () => {
  let sql: any, agents: any, launch: any, mcp: any, server: Server, base: string;
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };
  const unique = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;
  const create = async (extra: Record<string, unknown> = {}) => {
    const { status, json } = await send('POST', '/mcp-servers', {
      name: unique('srv'),
      command: 'npx',
      ...extra,
    });
    expect(status, JSON.stringify(json)).toBe(201);
    return json;
  };
  const department = async () =>
    (await sql`INSERT INTO departments(name) VALUES(${unique('Dept')}) RETURNING id,name`)[0];
  const listed = async (id: string) =>
    (await send('GET', '/mcp-servers')).json.find((x: any) => x.id === id);

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    agents = await import('../apps/api/src/agents');
    launch = await import('../apps/api/src/launch-agent');
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    mcp = await import('../apps/api/src/mcp-host-routes');
    app.use('/api/v1', (await import('../apps/api/src/mcp-routes')).mcpRoutes);
    app.use('/api/v1', mcp.mcpHostRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterAll(async () => {
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('creates, lists and patches servers; a duplicate name is a conflict', async () => {
    const created = await create({ envRefs: { GITHUB_PERSONAL_ACCESS_TOKEN: 'GITHUB_TOKEN' } });
    expect(created).toMatchObject({ transport: 'stdio', source: 'manual', enabled: true });
    expect((await send('POST', '/mcp-servers', { name: created.name, command: 'x' })).status).toBe(
      409,
    );
    const patched = await send('PATCH', `/mcp-servers/${created.id}`, { enabled: false });
    expect(patched.json).toMatchObject({
      enabled: false,
      command: 'npx',
      envRefs: { GITHUB_PERSONAL_ACCESS_TOKEN: 'GITHUB_TOKEN' },
    });
    expect(new Date(patched.json.updatedAt) >= new Date(created.updatedAt)).toBe(true);
    expect(await listed(created.id)).toMatchObject({
      enabled: false,
      access: { agents: [], departments: [] },
    });
    expect((await send('PATCH', `/mcp-servers/${randomUUID()}`, { enabled: true })).status).toBe(
      404,
    );
  });

  it('rejects incomplete servers, bad names and secret-shaped refs with 400', async () => {
    for (const body of [
      { name: unique('a') },
      { name: unique('b'), transport: 'http' },
      { name: 'bad__name', command: 'x' },
      { name: unique('c'), command: 'x', envRefs: { TOKEN: 'ghp_literal-secret' } },
      { name: unique('d'), command: 'x', headerRefs: { 'X-Api-Key': 'abc123' } },
    ]) {
      const { status, json } = await send('POST', '/mcp-servers', body);
      expect(status, JSON.stringify(body)).toBe(400);
      expect(json.issues.length).toBeGreaterThan(0);
    }
    const http = await create({ transport: 'http', command: null, url: 'https://x.example/mcp' });
    expect((await send('PATCH', `/mcp-servers/${http.id}`, { url: null })).status).toBe(400);
    // A migrated placeholder must be completed on its first edit.
    const [placeholder] =
      await sql`INSERT INTO mcp_servers(name,source) VALUES(${unique('Legacy Name')},'migrated') RETURNING id`;
    const refused = await send('PATCH', `/mcp-servers/${placeholder.id}`, { enabled: false });
    expect(refused.status).toBe(400);
    const fixed = await send('PATCH', `/mcp-servers/${placeholder.id}`, {
      name: unique('legacy'),
      command: 'docs-mcp',
    });
    expect(fixed.json).toMatchObject({ source: 'migrated', command: 'docs-mcp' });
  });

  it('replaces access atomically and refuses unknown or retired holders', async () => {
    const srv = await create();
    const [dev, ops] = [
      await agents.createAgent({ name: unique('A').slice(0, 10), runtime: 'claude' }),
      await agents.createAgent({ name: unique('B').slice(0, 10), runtime: 'codex' }),
    ];
    const eng = await department();
    const put = (body: unknown) => send('PUT', `/mcp-servers/${srv.id}/access`, body);
    const first = await put({
      agents: [{ agentId: dev.id, tools: ['search'] }, { agentId: ops.id }],
      departments: [{ departmentId: eng.id }],
    });
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    expect(first.json.access.departments).toEqual([
      { departmentId: eng.id, name: eng.name, tools: null },
    ]);
    expect(first.json.access.agents.map((x: any) => [x.agentId, x.tools]).sort()).toEqual(
      [
        [dev.id, ['search']],
        [ops.id, null],
      ].sort(),
    );
    expect((await agents.getAgent(dev.id)).mcpGrants).toEqual([
      { serverId: srv.id, tools: ['search'] },
    ]);
    const retired = await agents.createAgent({ name: unique('R').slice(0, 10), runtime: 'claude' });
    await agents.archiveAgent(retired.id);
    for (const body of [
      { agents: [{ agentId: ops.id }, { agentId: randomUUID() }] },
      { agents: [{ agentId: retired.id }] },
      { agents: [], departments: [{ departmentId: randomUUID() }] },
    ])
      expect((await put(body)).status).toBe(400);
    // Failed writes left the previous grants untouched.
    expect((await listed(srv.id)).access.agents).toHaveLength(2);
    expect((await put({ agents: [{ agentId: ops.id }] })).json.access).toMatchObject({
      agents: [{ agentId: ops.id }],
      departments: [],
    });
    expect((await send('PUT', `/mcp-servers/${randomUUID()}/access`, {})).status).toBe(404);
  });

  it('refuses delete while active agents or departments hold a grant; retired grants go with it', async () => {
    const srv = await create();
    const active = await agents.createAgent({
      name: unique('Act').slice(0, 12),
      runtime: 'claude',
      mcpGrants: [{ serverId: srv.id }],
    });
    const retired = await agents.createAgent({
      name: unique('Ret').slice(0, 12),
      runtime: 'claude',
      mcpGrants: [{ serverId: srv.id }],
    });
    await agents.archiveAgent(retired.id);
    const eng = await department();
    await sql`INSERT INTO department_mcp_grants(department_id,server_id) VALUES(${eng.id},${srv.id})`;
    const refused = await send('DELETE', `/mcp-servers/${srv.id}`);
    expect(refused.status).toBe(400);
    expect(refused.json.error).toContain(active.name);
    expect(refused.json.error).toContain(eng.name);
    expect(refused.json.error).not.toContain(retired.name);
    await send('PUT', `/mcp-servers/${srv.id}/access`, {});
    expect((await agents.getAgent(retired.id)).mcpGrants).toHaveLength(1);
    expect((await send('DELETE', `/mcp-servers/${srv.id}`)).json).toEqual({ ok: true });
    expect((await agents.getAgent(retired.id)).mcpGrants).toEqual([]);
    expect((await send('DELETE', `/mcp-servers/${srv.id}`)).status).toBe(404);
  });

  it('launches with agent ∪ department grants of enabled servers', async () => {
    const [both, agentOnly, deptOnly, wide, off] = [
      await create({ name: unique('both') }),
      await create({ name: unique('agent') }),
      await create({ name: unique('dept') }),
      await create({ name: unique('wide') }),
      await create({ name: unique('off'), enabled: false }),
    ];
    const eng = await department();
    const agent = await agents.createAgent({
      name: unique('L').slice(0, 10),
      runtime: 'claude',
      departmentId: eng.id,
      mcpGrants: [
        { serverId: both.id, tools: ['b', 'a'] },
        { serverId: agentOnly.id, tools: ['x'] },
        { serverId: wide.id, tools: null },
        { serverId: off.id },
      ],
    });
    await sql`INSERT INTO department_mcp_grants(department_id,server_id,tools) VALUES
      (${eng.id},${both.id},${['c', 'a']}),(${eng.id},${deptOnly.id},NULL),
      (${eng.id},${wide.id},${['y']}),(${eng.id},${off.id},NULL)`;
    const resolved = await sql.begin((tx: any) =>
      launch.resolveLaunch(tx, { agentId: agent.id, skillIds: [] }),
    );
    const byName = Object.fromEntries(resolved.carry.mcpServers.map((g: any) => [g.name, g.tools]));
    expect(byName).toEqual({
      [both.name]: ['a', 'b', 'c'],
      [agentOnly.name]: ['x'],
      [deptOnly.name]: null,
      [wide.name]: null,
    });
    const loner = await agents.createAgent({
      name: unique('N').slice(0, 10),
      runtime: 'claude',
      mcpGrants: [{ serverId: agentOnly.id }],
    });
    const plain = await sql.begin((tx: any) =>
      launch.resolveLaunch(tx, { agentId: loner.id, skillIds: [] }),
    );
    expect(plain.carry.mcpServers).toEqual([
      {
        name: agentOnly.name,
        transport: 'stdio',
        command: 'npx',
        args: [],
        url: null,
        envRefs: {},
        headerRefs: {},
        bearerTokenRef: null,
        tools: null,
      },
    ]);
    expect(plain.carry.mcpUnconfigured).toEqual([]);
  });

  it('carries complete servers with refs and names placeholders as unconfigured', async () => {
    const web = await create({
      transport: 'http',
      command: null,
      url: 'https://mcp.example/x',
      headerRefs: { 'X-Key': 'WEB_KEY' },
      bearerTokenRef: 'WEB_TOKEN',
    });
    const [placeholder] =
      await sql`INSERT INTO mcp_servers(name,source) VALUES(${unique('legacy')},'migrated') RETURNING id,name`;
    const agent = await agents.createAgent({
      name: unique('P').slice(0, 10),
      runtime: 'codex',
      mcpGrants: [{ serverId: web.id, tools: ['read'] }, { serverId: placeholder.id }],
    });
    const { carry } = await sql.begin((tx: any) =>
      launch.resolveLaunch(tx, { agentId: agent.id, skillIds: [] }),
    );
    expect(carry.mcpServers).toEqual([
      {
        name: web.name,
        transport: 'http',
        command: null,
        args: [],
        url: 'https://mcp.example/x',
        envRefs: {},
        headerRefs: { 'X-Key': 'WEB_KEY' },
        bearerTokenRef: 'WEB_TOKEN',
        tools: ['read'],
      },
    ]);
    expect(carry.mcpUnconfigured).toEqual([placeholder.name]);
  });

  it('imports a discovered server as an editable copy; an existing name is a conflict', async () => {
    const name = unique('found');
    const entry = {
      key: `claude-user:/home/.claude.json:${name}`,
      source: 'claude-user',
      origin: '/home/.claude.json',
      needsReview: true,
      server: { name, command: 'npx', envRefs: { GITHUB_TOKEN: 'GITHUB_TOKEN' } },
    };
    const literal = {
      ...entry,
      key: 'x',
      server: { ...entry.server, envRefs: { T: 'ghp_value' } },
    };
    expect(
      (await send('POST', '/runner/mcp-catalog', { servers: [literal], errors: [] })).status,
    ).toBe(400);
    expect(
      (await send('POST', '/runner/mcp-catalog', { servers: [entry], errors: [] })).status,
    ).toBe(200);
    expect((await send('POST', '/mcp-servers/import', { key: 'unknown' })).status).toBe(404);
    const imported = await send('POST', '/mcp-servers/import', { key: entry.key });
    expect(imported.status).toBe(201);
    expect(imported.json).toMatchObject({
      name,
      source: 'claude-user',
      envRefs: { GITHUB_TOKEN: 'GITHUB_TOKEN' },
      health: 'unknown',
    });
    expect((await send('PATCH', `/mcp-servers/${imported.json.id}`, { args: ['-y'] })).status).toBe(
      200,
    );
    expect(await send('POST', '/mcp-servers/import', { key: entry.key })).toEqual({
      status: 409,
      json: { error: 'A server with this name exists' },
    });
  });

  it('queues a check with refs only and stores the health the runner reports', async () => {
    const created = await create({ envRefs: { TOKEN: 'CHECK_TOKEN' } });
    expect((await send('POST', `/mcp-servers/${created.id}/check`)).status).toBe(202);
    const [command] =
      await sql`SELECT payload FROM commands WHERE type='check-mcp' AND payload->>'id'=${created.id}`;
    expect(command.payload.server).toMatchObject({
      name: created.name,
      envRefs: { TOKEN: 'CHECK_TOKEN' },
    });
    const report = (body: unknown) =>
      send('POST', `/runner/mcp-servers/${created.id}/health`, body);
    expect((await report({ health: 'ok', tools: ['search', 'fetch'], error: null })).status).toBe(
      200,
    );
    expect(await listed(created.id)).toMatchObject({
      health: 'ok',
      tools: ['search', 'fetch'],
      lastError: null,
    });
    await report({ health: 'error', tools: null, error: 'Upstream said token=abc123 is bad' });
    const failed = await listed(created.id);
    expect(failed).toMatchObject({ health: 'error', tools: ['search', 'fetch'] });
    expect(failed.lastError).toBe('Upstream said token=[REDACTED] is bad');
    expect(failed.lastErrorAt).toBeTruthy();
    expect((await report({ health: 'maybe', tools: null, error: null })).status).toBe(400);
    expect((await report({ health: 'ok', tools: [], error: null })).status).toBe(200);
    const [placeholder] =
      await sql`INSERT INTO mcp_servers(name,source) VALUES(${unique('old')},'migrated') RETURNING id`;
    expect((await send('POST', `/mcp-servers/${placeholder.id}/check`)).status).toBe(400);
    expect(await mcp.mcpHostRefs()).toContain('CHECK_TOKEN');
  });
});
