import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto, { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { sealSecret } from '../packages/shared/src/sealed';
// Opt-in like the other integration tests: needs a dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
const SECRET = 'crewfloor-test-sentinel-3Lp7Qx';

describe.skipIf(!enabled)('Test connection on PostgreSQL (#219)', () => {
  let sql: any, server: Server, base: string;
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };
  const connection = async (fields: Record<string, unknown> = {}) =>
    (
      await send('POST', '/connections', {
        name: 'Test ' + randomUUID(),
        kind: 'github_token',
        credentialRef: 'CREWFLOOR_TEST_GITHUB',
        ...fields,
      })
    ).json;
  const pending = (id: string) =>
    sql`SELECT id, payload FROM commands WHERE type='connection.test' AND status='pending'
      AND payload->>'connectionId'=${id}`;
  const listed = async (id: string) =>
    (await send('GET', '/connections')).json.find((x: any) => x.id === id);
  const queue = async (id: string) => {
    expect((await send('POST', `/connections/${id}/test`)).status).toBe(202);
    const [command] = await pending(id);
    // Taken by the runner, as its ack does, so the next test can queue again.
    await sql`UPDATE commands SET status='accepted' WHERE id=${command.id}`;
    return command;
  };
  const report = (id: string, body: Record<string, unknown>) =>
    send('POST', `/runner/connections/${id}/test`, body);

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    const { agentRoutes } = await import('../apps/api/src/agent-routes');
    const { connectionTestRoutes } = await import('../apps/api/src/connection-test');
    // express is a dependency of apps/api only.
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    // requireAuth's part: these runner calls come from the default runner (#55 checks the target).
    const [runner] = await sql`SELECT id FROM runners WHERE is_default`;
    app.use((req: any, _res: unknown, next: () => void) => {
      req.runner = { id: runner.id, isDefault: true };
      next();
    });
    app.use('/api/v1', agentRoutes, connectionTestRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterAll(async () => {
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('queues one pending test with the reference, never a value', async () => {
    const c = await connection();
    await send('POST', `/connections/${c.id}/test`);
    await send('POST', `/connections/${c.id}/test`);
    const commands = await pending(c.id);
    expect(commands).toHaveLength(1);
    expect(commands[0].payload).toEqual({
      connectionId: c.id,
      name: c.name,
      kind: 'github_token',
      credentialRef: 'CREWFLOOR_TEST_GITHUB',
      sealed: null,
      keyId: null,
      credentialSource: 'env',
      baseUrl: null,
      jira: null,
      appId: null,
    });
  });

  it('stores the account label, then a redacted one-line error', async () => {
    const c = await connection();
    const first = await queue(c.id);
    expect(
      (await report(c.id, { commandId: first.id, accountLabel: 'octo', error: null })).status,
    ).toBe(200);
    expect(await listed(c.id)).toMatchObject({ accountLabel: 'octo', lastError: null });
    expect((await listed(c.id)).checkedAt).toBeTruthy();
    const second = await queue(c.id);
    await report(c.id, {
      commandId: second.id,
      accountLabel: null,
      error: 'GitHub rejected the key\nsk-ant-api03-abcdefghijklmnopqrstuvwxyz',
    });
    const row = await listed(c.id);
    expect(row.accountLabel).toBeNull();
    expect(row.lastError).not.toContain('abcdefghijklmnop');
    expect(row.lastError).not.toContain('\n');
  });

  it('clears the result on edit and drops a late result for the old key', async () => {
    const c = await connection();
    const old = await queue(c.id);
    await report(c.id, { commandId: old.id, accountLabel: 'octo', error: null });
    const edited = (
      await send('PATCH', `/connections/${c.id}`, { credentialRef: 'CREWFLOOR_TEST_OTHER' })
    ).json;
    expect(edited).toMatchObject({ accountLabel: null, checkedAt: null, lastError: null });
    await report(c.id, { commandId: old.id, accountLabel: 'stale', error: null });
    expect(await listed(c.id)).toMatchObject({ accountLabel: null, checkedAt: null });
    // A result for another connection's command is dropped too.
    const other = await connection();
    const foreign = await queue(other.id);
    await report(c.id, { commandId: foreign.id, accountLabel: 'foreign', error: null });
    expect((await listed(c.id)).accountLabel).toBeNull();
  });

  it('drops a still waiting test on edit, so the next click queues the new settings', async () => {
    const c = await connection();
    await send('POST', `/connections/${c.id}/test`);
    await send('PATCH', `/connections/${c.id}`, { credentialRef: 'CREWFLOOR_TEST_OTHER' });
    expect(await pending(c.id)).toHaveLength(0);
    await send('POST', `/connections/${c.id}/test`);
    const [next] = await pending(c.id);
    expect(next.payload.credentialRef).toBe('CREWFLOOR_TEST_OTHER');
  });

  it('tests a sealed key with its ciphertext only and accepts its result', async () => {
    const ecdh = crypto.createECDH('prime256v1');
    const sealKey = {
      keyId: crypto.randomBytes(8).toString('hex'),
      publicKey: ecdh.generateKeys().toString('base64'),
    };
    const sealedSecret = await sealSecret(SECRET, sealKey);
    const c = await connection({
      kind: 'anthropic_key',
      credentialSource: 'sealed',
      credentialRef: null,
      sealedSecret,
      keyId: sealKey.keyId,
      secretHint: SECRET.slice(-4),
    });
    const command = await queue(c.id);
    expect(command.payload).toMatchObject({ sealed: sealedSecret, keyId: sealKey.keyId });
    expect(JSON.stringify(command.payload)).not.toContain(SECRET);
    await report(c.id, { commandId: command.id, accountLabel: 'Key accepted', error: null });
    const row = await listed(c.id);
    expect(row.accountLabel).toBe('Key accepted');
    expect(row).not.toHaveProperty('sealedSecret');
  });

  it('carries the Jira site and email from a task source; refuses local sign-in', async () => {
    const c = await connection({ kind: 'jira_token' });
    expect((await queue(c.id)).payload.jira).toBeNull();
    const config = { site: 'acme.atlassian.net', email: 'a@example.com', projectKey: 'ENG' };
    await sql`INSERT INTO task_sources(name,kind,config,connection_id)
      VALUES(${'Jira ' + randomUUID()},'jira',${sql.json(config)},${c.id})`;
    expect((await queue(c.id)).payload.jira).toEqual({
      site: 'acme.atlassian.net',
      email: 'a@example.com',
    });
    await sql`DELETE FROM task_sources WHERE connection_id=${c.id}`;
    const local = await connection({ kind: 'claude_local_login', credentialRef: null });
    const refused = await send('POST', `/connections/${local.id}/test`);
    expect(refused.status).toBe(400);
    expect(await pending(local.id)).toHaveLength(0);
    expect((await send('POST', `/connections/${randomUUID()}/test`)).status).toBe(404);
  });
});
