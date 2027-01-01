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

describe.skipIf(!enabled)('Plugin steps on PostgreSQL (#4)', () => {
  let sql: any, agents: any, launch: any, server: Server, base: string;
  const tag = randomUUID().slice(0, 6);
  const seen = { digest: 'a'.repeat(64) };
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };
  const entry = (name: string, version = '1.0.0', hooks: string[] = []) => ({
    name: `${name}-${tag}`,
    marketplace: 'team',
    version,
    path: `/host/.claude/plugins/cache/team/${name}-${tag}/${version}`,
    contents: { skills: [], agents: [], commands: [], hooks, mcpServers: [] },
  });
  const pluginId = (name: string) => `${name}-${tag}@team`;
  const noAccess = { agentIds: [], departmentIds: [], allAgents: false };
  const start = async (job: object) => (await send('POST', '/host-plugins/jobs', job)).json.id;
  const state = async (id: string) => (await send('GET', `/host-plugins/jobs/${id}`)).json;
  const answer = (id: string, body: object) => send('POST', `/runner/plugin-jobs/${id}`, body);
  const done = (op: string, name: string, plugins: object[]) => ({
    result: { op, pluginId: pluginId(name), report: { plugins, errors: [] } },
  });
  const row = async (name: string) =>
    (await send('GET', '/host-plugins')).json.find((p: any) => p.name === `${name}-${tag}`);
  const carried = async (agentId: string) =>
    (
      await sql.begin((tx: any) => launch.resolveLaunch(tx, { agentId, skillIds: [] }))
    ).carry.plugins.map((p: any) => p.name);
  const newAgent = async () =>
    (
      await agents.createAgent({
        name: `P${randomUUID().slice(0, 8)}`,
        runtime: 'claude',
      })
    ).id;
  const online = (at = new Date()) => sql`
    INSERT INTO settings (key, value) VALUES ('runner', ${sql.json({ lastSeen: at.toISOString() })})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    agents = await import('../apps/api/src/agents');
    launch = await import('../apps/api/src/launch-agent');
    const plugins = await import('../apps/api/src/plugin-routes');
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.get('/api/v1/host-plugins', async (_req: any, res: any) =>
      res.json(await plugins.listHostPlugins()),
    );
    app.use('/api/v1', plugins.pluginRoutes);
    app.use('/api/v1', (await import('../apps/api/src/plugin-jobs')).pluginJobRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    await online();
  });
  afterAll(async () => {
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('gives a new plugin to the chosen agent only, also when it could be for everyone', async () => {
    const [chosen, other] = [await newAgent(), await newAgent()];
    const access = { ...noAccess, agentIds: [chosen] };
    const id = await start({ op: 'install', pluginId: pluginId('one'), seen, access });
    const [command] = await sql`SELECT type, payload FROM commands WHERE id=${id}`;
    // The runner gets the step, not who may use the plugin.
    expect(command).toEqual({
      type: 'plugin.job',
      payload: { op: 'install', pluginId: pluginId('one'), seen },
    });
    expect(await state(id)).toMatchObject({ status: 'pending' });
    expect((await answer(id, done('install', 'one', [entry('one')]))).status).toBe(200);
    expect(await state(id)).toMatchObject({ status: 'done', error: null });
    expect(await carried(chosen)).toContain(`one-${tag}`);
    expect(await carried(other)).not.toContain(`one-${tag}`);
  });

  it('gives no agent the access it had before the plugin was removed', async () => {
    const [before, after] = [await newAgent(), await newAgent()];
    const install = async (agentId: string) => {
      const access = { ...noAccess, agentIds: [agentId] };
      const id = await start({ op: 'install', pluginId: pluginId('again'), seen, access });
      await answer(id, done('install', 'again', [entry('again')]));
    };
    await install(before);
    const removal = await start({ op: 'uninstall', pluginId: pluginId('again') });
    await answer(removal, done('uninstall', 'again', []));
    expect((await row('again')).installed).toBe(false);
    await install(after);
    expect((await row('again')).access.agents.map((a: any) => a.agentId)).toEqual([after]);
    expect(await carried(before)).not.toContain(`again-${tag}`);
  });

  it('makes a plugin for all agents only when it is light', async () => {
    const access = { ...noAccess, allAgents: true };
    for (const [name, hooks] of [
      ['light', []],
      ['heavy', ['Stop']],
    ] as const) {
      const id = await start({ op: 'install', pluginId: pluginId(name), seen, access });
      await answer(id, done('install', name, [entry(name, '1.0.0', [...hooks])]));
    }
    expect((await row('light')).global).toBe(true);
    expect((await row('heavy')).global).toBe(false);
  });

  it('keeps who uses a plugin when it is updated, and the last update check between scans', async () => {
    const agentId = await newAgent();
    const access = { ...noAccess, agentIds: [agentId] };
    const id = await start({ op: 'install', pluginId: pluginId('up'), seen, access });
    await answer(id, done('install', 'up', [entry('up')]));
    const latest = { [pluginId('up')]: '1.1.0' };
    await send('POST', '/runner/plugins', { plugins: [entry('up')], errors: [], latest });
    await send('POST', '/runner/plugins', { plugins: [entry('up')], errors: [] });
    expect(await row('up')).toMatchObject({ version: '1.0.0', latestVersion: '1.1.0' });
    const update = await start({ op: 'update', pluginId: pluginId('up'), seen });
    await answer(update, done('update', 'up', [entry('up', '1.1.0')]));
    expect(await row('up')).toMatchObject({ version: '1.1.0', access: { agents: [{ agentId }] } });
  });

  it('says why a step failed, without secrets, and leaves the list as it was', async () => {
    const before = (await send('GET', '/host-plugins')).json;
    const id = await start({
      op: 'install',
      pluginId: pluginId('bad'),
      seen,
      access: noAccess,
    });
    await answer(id, { error: 'Not found, token=ghp_abcdefghijklmnopqrstuvwxyz0123456789' });
    const failed = await state(id);
    expect(failed.status).toBe('failed');
    expect(failed.error).toContain('Not found');
    expect(failed.error).not.toContain('ghp_');
    expect((await send('GET', '/host-plugins')).json).toEqual(before);
    // The first answer counts.
    await answer(id, done('install', 'bad', [entry('bad')]));
    expect((await state(id)).status).toBe('failed');
  });

  it('refuses an answer to another step', async () => {
    const id = await start({ op: 'uninstall', pluginId: pluginId('one') });
    expect((await answer(id, done('install', 'one', []))).status).toBe(400);
    expect((await state(id)).status).toBe('pending');
  });

  it('stops waiting for a runner that does not answer, and drops old steps', async () => {
    const id = await start({ op: 'search', query: '' });
    await sql`UPDATE plugin_jobs SET created_at = now() - interval '6 minutes' WHERE id=${id}`;
    expect(await state(id)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('did not answer'),
    });
    await sql`UPDATE plugin_jobs SET created_at = now() - interval '2 days' WHERE id=${id}`;
    await start({ op: 'search', query: '' });
    expect((await send('GET', `/host-plugins/jobs/${id}`)).status).toBe(404);
  });

  it('asks nothing of an offline runner, and refuses unknown agents', async () => {
    const access = { ...noAccess, agentIds: [randomUUID()] };
    const job = { op: 'install', pluginId: pluginId('x'), seen, access };
    expect(await send('POST', '/host-plugins/jobs', job)).toMatchObject({
      status: 400,
      json: { error: 'One or more agents are missing' },
    });
    await online(new Date(0));
    expect(await send('POST', '/host-plugins/jobs', { op: 'search', query: '' })).toMatchObject({
      status: 503,
      json: { error: 'The runner is offline' },
    });
    await online();
  });
});
