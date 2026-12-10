import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { boundEventData } from '../packages/shared/src/index';
import { createClaudeSdkAdapter, type QueryFn } from '../apps/runner/src/claude-sdk';
import { withPermissions } from '../apps/runner/src/permissions';
import { sealSecret } from '../packages/shared/src/sealed';
import { loadRunnerKey } from '../apps/runner/src/runner-key';
import { resolveSecret } from '../apps/runner/src/config';
import os from 'node:os';
import path from 'node:path';
// Opt-in like the other integration tests: needs a dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
// Deliberately outside redact()'s patterns, so only "never sent" can make this pass.
const SENTINEL = 'crewfloor-sentinel-7Q2x9Lm4Vt';
const REF = 'CREWFLOOR_SENTINEL_KEY';

describe.skipIf(!enabled)('Connection credentials on PostgreSQL', () => {
  let sql: any, service: any, server: Server, base: string;
  const responses: unknown[] = [];
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json();
    responses.push(json);
    return { status: res.status, json };
  };
  const call = async (method: string, path: string, body?: unknown) => {
    const { status, json } = await send(method, path, body);
    expect(status).toBeLessThan(300);
    return json;
  };
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'deny',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const sentinelAgent = async () => {
    const connection = await call('POST', '/connections', {
      name: 'Sentinel ' + randomUUID(),
      kind: 'anthropic_key',
      credentialRef: REF,
    });
    const agent = await call('POST', '/agents', {
      name: 'Sentinel ' + randomUUID().slice(0, 6),
      runtime: 'claude',
      model: 'sonnet',
      connectionId: connection.id,
      permissions,
    });
    return { connection, agent };
  };
  const project = async () => {
    const projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'sentinel',${'/test/' + projectId})`;
    return projectId;
  };
  // Written the way the heartbeat handler stores it; the route itself listens on import.
  const reportConnections = (connections: Record<string, boolean>) =>
    sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ connections, lastSeen: new Date().toISOString() })})
        ON CONFLICT (key) DO UPDATE SET value=excluded.value`;
  beforeAll(async () => {
    process.env[REF] = SENTINEL;
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    const { agentRoutes } = await import('../apps/api/src/agent-routes');
    // express is a dependency of apps/api only.
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', agentRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterAll(async () => {
    delete process.env[REF];
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('stores only the connection reference and never the value anywhere', async () => {
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    const { connection, agent } = await sentinelAgent();
    await call('GET', '/connections');
    await call('GET', '/agents');
    await call('GET', `/agents/${agent.id}`);

    const projectId = await project();
    const run = await service.enqueueRun({ projectId, prompt: 'Fixture only', agentId: agent.id });
    responses.push(run);
    expect(run.input.connection).toEqual({
      name: connection.name,
      kind: 'anthropic_key',
      credentialRef: REF,
      sealed: null,
      keyId: null,
      baseUrl: null,
    });

    // The runner side: a fixture SDK run whose child env holds the value, plus a permission deny.
    let childEnv: Record<string, string | undefined> = {};
    const query = (({ options }) => {
      childEnv = options.env ?? {};
      return Object.assign(
        (async function* () {
          yield { type: 'system', subtype: 'init', session_id: 'root', uuid: 'init' };
          await options.canUseTool!(
            'Bash',
            { command: `echo $${REF}` },
            { signal: new AbortController().signal, toolUseID: 't1', requestId: 'p1' },
          );
          yield { type: 'result', is_error: false, usage: { input_tokens: 1 } };
        })(),
        { interrupt: async () => undefined },
      );
    }) as QueryFn;
    let sequence = 0;
    const sourceId = 'runner:' + randomUUID();
    const context = withPermissions(run.input.permissions, {
      signal: new AbortController().signal,
      approve: async () => true,
      emit: (type, data) =>
        service.ingest({
          id: randomUUID(),
          runId: run.id,
          sourceId,
          sequence: sequence++,
          type,
          data: boundEventData(type, data),
          at: new Date().toISOString(),
        }),
    });
    await createClaudeSdkAdapter(query).run({ ...run.input, id: run.id, path: '/tmp' }, context);
    expect(childEnv.ANTHROPIC_API_KEY).toBe(SENTINEL);

    const events = await sql`SELECT type,data FROM events WHERE run_id=${run.id}`;
    expect(events.map((e: any) => e.type)).toContain('error');
    const tables = await sql`SELECT tablename FROM pg_tables WHERE schemaname='public'`;
    const database: string[] = [];
    for (const { tablename } of tables)
      for (const row of await sql`SELECT t::text AS row FROM ${sql(tablename)} t`)
        database.push(row.row);

    const seen = JSON.stringify([responses, database, log.mock.calls, error.mock.calls]);
    expect(seen).toContain(REF);
    expect(seen).not.toContain(SENTINEL);
    log.mockRestore();
    error.mockRestore();
  });

  it('refuses a launch on a reported-missing key and guards connection removal', async () => {
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    const [previous] = await sql`SELECT value FROM settings WHERE key='runner'`;
    try {
      const { connection, agent } = await sentinelAgent();
      const projectId = await project();
      const launch = { projectId, prompt: 'Fixture only', agentId: agent.id };

      await reportConnections({});
      const accepted = await service.enqueueRun(launch);
      await reportConnections({ [REF]: true });
      responses.push(await service.enqueueRun(launch));

      await reportConnections({ [REF]: false });
      const refusedId = randomUUID();
      const refused = await service.enqueueRun(launch, refusedId).catch((e: Error) => e);
      expect(refused).toBeInstanceOf(Error);
      expect(refused.message).toContain(REF);
      expect(refused.message).toContain(connection.name);
      responses.push(refused.message);
      expect(await sql`SELECT id FROM runs WHERE id=${refusedId}`).toHaveLength(0);
      // An idempotent replay of the accepted launch still returns the stored run.
      expect((await service.enqueueRun(launch, accepted.id)).id).toBe(accepted.id);

      const inUse = await send('DELETE', `/connections/${connection.id}`);
      expect(inUse.status).toBe(400);
      expect(inUse.json.error).toContain(agent.name);
      await call('DELETE', `/agents/${agent.id}`);
      await call('DELETE', `/connections/${connection.id}`);
      const [archived] = await sql`SELECT connection_id FROM agents WHERE id=${agent.id}`;
      expect(archived.connection_id).toBeNull();
      expect((await send('DELETE', `/connections/${connection.id}`)).status).toBe(404);

      const seen = JSON.stringify([responses, log.mock.calls, error.mock.calls]);
      expect(seen).not.toContain(SENTINEL);
    } finally {
      if (previous)
        await sql`UPDATE settings SET value=${sql.json(previous.value)} WHERE key='runner'`;
      else await sql`DELETE FROM settings WHERE key='runner'`;
      log.mockRestore();
      error.mockRestore();
    }
  });
  it('stores, routes and runs a pasted key as ciphertext only (#219)', async () => {
    const PASTED = 'crewfloor-pasted-sentinel-8Rk3Jw6Yd';
    const file = path.join(os.tmpdir(), `crewfloor-key-${randomUUID()}`, 'runner-key');
    const key = loadRunnerKey(file, '');
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    const [previous] = await sql`SELECT value FROM settings WHERE key='runner'`;
    const seen: unknown[] = [];
    try {
      const { keyId, publicKey } = key;
      await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ sealKey: { keyId, publicKey }, lastSeen: new Date().toISOString() })})
        ON CONFLICT (key) DO UPDATE SET value=excluded.value`;
      const sealed = async () => ({
        credentialSource: 'sealed',
        sealedSecret: await sealSecret(PASTED, key),
        keyId,
        secretHint: PASTED.slice(-4),
      });
      // A plaintext key in the sealed field is refused at the boundary.
      const plain = await send('POST', '/connections', {
        name: 'Plain ' + randomUUID(),
        kind: 'anthropic_key',
        credentialSource: 'sealed',
        sealedSecret: PASTED,
        keyId,
      });
      expect(plain.status).toBe(400);
      const connection = await call('POST', '/connections', {
        name: 'Sealed ' + randomUUID(),
        kind: 'anthropic_key',
        ...(await sealed()),
      });
      expect(connection).not.toHaveProperty('sealedSecret');
      expect(connection.credentialRef).toBeNull();
      // Replace key re-seals; a name-only edit keeps the stored key.
      await call('PATCH', `/connections/${connection.id}`, await sealed());
      await call('PATCH', `/connections/${connection.id}`, { name: connection.name + ' x' });
      const agent = await call('POST', '/agents', {
        name: 'Sealed ' + randomUUID().slice(0, 6),
        runtime: 'claude',
        model: 'sonnet',
        connectionId: connection.id,
        permissions,
      });
      const run = await service.enqueueRun({
        projectId: await project(),
        prompt: 'Fixture only',
        agentId: agent.id,
      });
      seen.push(run);
      expect(run.input.connection.credentialRef).toBeNull();
      expect(run.input.connection.keyId).toBe(keyId);
      expect(resolveSecret(run.input.connection, key)).toBe(PASTED);

      // A tracker sync command carries the sealed key, and the runner opens it.
      const github = await call('POST', '/connections', {
        name: 'Sealed GitHub ' + randomUUID(),
        kind: 'github_token',
        ...(await sealed()),
      });
      const [source] =
        await sql`INSERT INTO task_sources(name,kind,connection_id) VALUES(${'Sealed ' + randomUUID()},'fake',${github.id}) RETURNING id`;
      await (await import('../apps/api/src/task-sources')).taskSourceTick();
      const [command] =
        await sql`SELECT payload FROM commands WHERE type='task-source-sync' AND payload->>'sourceId'=${source.id}`;
      expect(resolveSecret(command.payload.connection, key)).toBe(PASTED);

      // Another runner key: the launch is refused with "re-enter", never replayed.
      const rotated = loadRunnerKey(file + '-rotated', '');
      await sql`UPDATE settings SET value=jsonb_set(value,'{sealKey,keyId}',${sql.json(rotated.keyId)}) WHERE key='runner'`;
      const refused = await service
        .enqueueRun({ projectId: await project(), prompt: 'Fixture only', agentId: agent.id })
        .catch((e: Error) => e);
      expect(refused.message).toContain('re-enter the key');

      await call('GET', '/connections');
      const tables = await sql`SELECT tablename FROM pg_tables WHERE schemaname='public'`;
      const database: string[] = [];
      for (const { tablename } of tables)
        for (const row of await sql`SELECT t::text AS row FROM ${sql(tablename)} t`)
          database.push(row.row);
      // Events are what SSE streams, so the database dump covers it; commands are in it too.
      const all = JSON.stringify([responses, seen, database, log.mock.calls, error.mock.calls]);
      expect(all).toContain(keyId);
      expect(all).not.toContain(PASTED);
      await sql`DELETE FROM task_sources WHERE id=${source.id}`;
      await sql`DELETE FROM commands WHERE payload->>'sourceId'=${source.id}`;
    } finally {
      if (previous)
        await sql`UPDATE settings SET value=${sql.json(previous.value)} WHERE key='runner'`;
      else await sql`DELETE FROM settings WHERE key='runner'`;
      log.mockRestore();
      error.mockRestore();
    }
  });
});
