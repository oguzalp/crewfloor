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

describe.skipIf(!enabled)('Host plugins on PostgreSQL (#144)', () => {
  let sql: any, agents: any, launch: any, migrations: any, server: Server, base: string;
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };
  const tag = randomUUID().slice(0, 6);
  const empty = { skills: [], agents: [], commands: [], hooks: [], mcpServers: [] };
  const entry = (name: string, contents: object = {}) => ({
    name: `${name}-${tag}`,
    marketplace: 'fixture',
    version: '1.0.0',
    path: `/host/.claude/plugins/cache/fixture/${name}-${tag}/1.0.0`,
    contents: { ...empty, ...contents },
  });
  const light = entry('light', { skills: [{ name: 'draft', description: 'Drafts' }] });
  const hooks = entry('hooks', { hooks: ['SessionStart'] });
  const mcp = entry('mcp', { mcpServers: ['search'] });
  const report = (plugins: object[] | null, errors: string[] = []) =>
    send('POST', '/runner/plugins', { plugins, errors });
  const byName = async () =>
    Object.fromEntries(
      (await send('GET', '/host-plugins')).json.map((p: any) => [p.name.replace(`-${tag}`, ''), p]),
    );
  const carried = async (agentId: string) =>
    (
      await sql.begin((tx: any) => launch.resolveLaunch(tx, { agentId, skillIds: [] }))
    ).carry.plugins.map((p: any) => p.name.replace(`-${tag}`, ''));
  const unique = (prefix: string) => `${prefix}${randomUUID().slice(0, 6)}`;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    migrations = await import('../apps/api/src/migrate');
    await migrations.migrate();
    agents = await import('../apps/api/src/agents');
    launch = await import('../apps/api/src/launch-agent');
    const routes = await import('../apps/api/src/plugin-routes');
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.get('/api/v1/host-plugins', async (_req: any, res: any) =>
      res.json(await routes.listHostPlugins()),
    );
    app.use('/api/v1', routes.pluginRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterAll(async () => {
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('stores a report, flags heavy plugins, and marks dropped ones not installed', async () => {
    expect((await report([light, hooks, mcp])).status).toBe(200);
    let plugins = await byName();
    expect(plugins.light).toMatchObject({ heavy: false, installed: true, global: true });
    expect(plugins.hooks.heavy).toBe(true);
    expect(plugins.mcp.heavy).toBe(true);
    // A heavy flag sent by the runner is ignored: the API derives it from the contents.
    await report([{ ...light, heavy: true }, hooks]);
    plugins = await byName();
    expect(plugins.light.heavy).toBe(false);
    expect(plugins.mcp.installed).toBe(false);
    // An unreadable registry keeps the list and records why.
    await report(null, ['Plugins could not be read: EACCES']);
    expect((await byName()).hooks.installed).toBe(true);
    const [status] = await sql`SELECT value FROM settings WHERE key='pluginDiscovery'`;
    expect(status.value).toMatchObject({
      readable: false,
      errors: [expect.stringContaining('EACCES')],
    });
    expect((await report([{ ...light, name: 'bad_name' }])).status).toBe(400);
    await report([light, hooks, mcp]);
  });

  it('loads light plugins for every Claude agent and heavy ones only by grant', async () => {
    const plugins = await byName();
    const eng = (
      await sql`INSERT INTO departments(name) VALUES(${unique('Dept')}) RETURNING id`
    )[0];
    const dev = await agents.createAgent({
      name: unique('Dev'),
      runtime: 'claude',
      departmentId: eng.id,
    });
    const other = await agents.createAgent({ name: unique('Oth'), runtime: 'claude' });
    const codex = await agents.createAgent({
      name: unique('Cdx'),
      runtime: 'codex',
      departmentId: eng.id,
    });
    const mine = (names: string[]) => names.filter((n) => ['light', 'hooks', 'mcp'].includes(n));
    expect(mine(await carried(dev.id))).toEqual(['light']);
    expect(mine(await carried(codex.id))).toEqual([]);

    const access = await send('PUT', `/host-plugins/${plugins.hooks.id}/access`, {
      departmentIds: [eng.id],
    });
    expect(access.json.access.departments).toHaveLength(1);
    await agents.updateAgent(other.id, { pluginIds: [plugins.mcp.id] });
    expect(mine(await carried(dev.id))).toEqual(['hooks', 'light']);
    expect(mine(await carried(other.id))).toEqual(['light', 'mcp']);
    const resolved = await sql.begin((tx: any) =>
      launch.resolveLaunch(tx, { agentId: other.id, skillIds: [] }),
    );
    expect(resolved.carry.plugins.find((p: any) => p.name === plugins.mcp.name)).toEqual({
      name: plugins.mcp.name,
      path: mcp.path,
      version: '1.0.0',
    });

    // Per-agent opt-out of an inherited plugin; the other agent keeps it.
    await agents.updateAgent(dev.id, { disabledPluginIds: [plugins.light.id, plugins.hooks.id] });
    expect(mine(await carried(dev.id))).toEqual([]);
    expect(mine(await carried(other.id))).toEqual(['light', 'mcp']);
    expect((await agents.getAgent(dev.id)).disabledPluginIds.sort()).toEqual(
      [plugins.light.id, plugins.hooks.id].sort(),
    );

    // Off for all agents wins over grants; "available to all" off keeps grants working.
    await send('PATCH', `/host-plugins/${plugins.mcp.id}`, { enabled: false });
    await send('PATCH', `/host-plugins/${plugins.light.id}`, { global: false });
    expect(mine(await carried(other.id))).toEqual([]);
    await agents.updateAgent(other.id, { pluginIds: [plugins.mcp.id, plugins.light.id] });
    expect(mine(await carried(other.id))).toEqual(['light']);
    await send('PATCH', `/host-plugins/${plugins.mcp.id}`, { enabled: true });
    await send('PATCH', `/host-plugins/${plugins.light.id}`, { global: true });

    // An uninstalled plugin is never carried, even when granted.
    await report([light, hooks]);
    expect(mine(await carried(other.id))).toEqual(['light']);
    await report([light, hooks, mcp]);
  });

  it('refuses unknown plugins, agents and departments', async () => {
    const plugins = await byName();
    await expect(
      agents.createAgent({ name: unique('Bad'), runtime: 'claude', pluginIds: [randomUUID()] }),
    ).rejects.toThrow('Plugin not found');
    for (const body of [{ agentIds: [randomUUID()] }, { departmentIds: [randomUUID()] }])
      expect((await send('PUT', `/host-plugins/${plugins.hooks.id}/access`, body)).status).toBe(
        400,
      );
    expect((await send('PATCH', `/host-plugins/${randomUUID()}`, { enabled: true })).status).toBe(
      404,
    );
    expect(
      (await send('PATCH', `/host-plugins/${plugins.hooks.id}`, { heavy: false })).status,
    ).toBe(400);
  });

  it('rolls 0028 back and forward on a populated database', async () => {
    const plugins = await byName();
    const agent = await agents.createAgent({
      name: unique('Mig'),
      runtime: 'claude',
      pluginIds: [plugins.hooks.id],
    });
    await migrations.rollback(27);
    expect((await sql`SELECT to_regclass('host_plugins') t`)[0].t).toBeNull();
    expect((await sql`SELECT to_regclass('agent_plugins') t`)[0].t).toBeNull();
    expect(await sql`SELECT id FROM agents WHERE id=${agent.id}`).toHaveLength(1);
    await migrations.migrate();
    expect((await sql`SELECT count(*)::int c FROM host_plugins`)[0].c).toBe(0);
    expect((await agents.getAgent(agent.id)).pluginIds).toEqual([]);
  });
});
