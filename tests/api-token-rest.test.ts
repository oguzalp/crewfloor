import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mcpTestsEnabled, startMcpApi } from './fixtures/mcp-api';

/** Personal API tokens on the REST API (#83), against the real API process. */
describe.skipIf(!mcpTestsEnabled)('API tokens on /api/v1 (#83)', () => {
  let api: Awaited<ReturnType<typeof startMcpApi>>;
  let base: string, sql: any;
  const call = (token: string, method: string, path: string, body?: object) =>
    fetch(`${base}/api/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body && { 'content-type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });

  beforeAll(async () => {
    api = await startMcpApi();
    ({ base, sql } = api);
  });
  afterAll(() => api?.stop());

  it('reads with a read token and refuses its writes', async () => {
    const { token } = await api.createToken({ name: 'Reader', scopes: ['read'] });
    expect((await call(token, 'GET', '/state')).status).toBe(200);
    expect((await call(token, 'GET', '/openapi.json')).status).toBe(200);
    const write = await call(token, 'POST', '/tasks', { title: 'Nope' });
    expect(write.status).toBe(403);
    expect((await write.json()).error).toBe('This API token needs the tasks:write scope');
  });

  it('writes tasks without an Origin header and records the token in the audit log', async () => {
    const { token, id } = await api.createToken({ name: 'Script' });
    const created = await call(token, 'POST', '/tasks', { title: 'From curl' });
    expect(created.status).toBe(201);
    const task = await created.json();
    const patched = await call(token, 'PATCH', `/tasks/${task.id}`, { status: 'in_progress' });
    expect(patched.status).toBe(200);
    // The audit row is written after the response is sent.
    const audited = async () =>
      (await sql`SELECT method, path FROM audit_log WHERE api_token_id=${id} ORDER BY id`).map(
        (r: any) => `${r.method} ${r.path}`,
      );
    await expect.poll(audited).toEqual(['POST /api/v1/tasks', `PATCH /api/v1/tasks/${task.id}`]);
    const audit = await (
      await fetch(`${base}/api/v1/audit?limit=5`, { headers: { cookie: api.cookie } })
    ).json();
    expect(audit.find((e: any) => e.path === '/api/v1/tasks').apiToken).toEqual({
      id,
      name: 'Script',
    });
  });

  it('never manages tokens, accounts or configuration, whatever the scopes', async () => {
    const { token } = await api.createToken({
      name: 'Everything',
      scopes: ['read', 'tasks:write', 'runs:write', 'approvals:decide'],
    });
    for (const [method, path, body] of [
      ['POST', '/api-tokens', { name: 'minted' }],
      ['GET', '/api-tokens', undefined],
      ['POST', '/auth/password', { current: 'x', password: 'y' }],
      ['GET', '/audit', undefined],
      ['PUT', '/settings/concurrency', { global: 1 }],
      ['POST', '/agents', { name: 'x' }],
    ] as const)
      expect((await call(token, method, path, body)).status, `${method} ${path}`).toBe(403);
  });

  it("keeps a viewer's token to reads", async () => {
    const { token } = await api.createToken({ name: 'Viewer' });
    const [owner] = await sql`SELECT user_id FROM api_tokens WHERE name='Viewer'`;
    await sql`UPDATE memberships SET role='viewer' WHERE user_id=${owner.user_id}`;
    try {
      expect((await call(token, 'GET', '/goals')).status).toBe(200);
      expect((await call(token, 'POST', '/tasks', { title: 'No' })).status).toBe(403);
    } finally {
      await sql`UPDATE memberships SET role='owner' WHERE user_id=${owner.user_id}`;
    }
  });

  it('answers 401 for an unknown, revoked or expired token', async () => {
    const unknown = await call('cf_pat_unknown', 'GET', '/state');
    expect(unknown.status).toBe(401);
    expect(unknown.headers.get('www-authenticate')).toBe('Bearer');
    const { token, id } = await api.createToken({ name: 'Short' });
    await sql`UPDATE api_tokens SET expires_at = now() - interval '1 second' WHERE id=${id}`;
    expect((await call(token, 'GET', '/state')).status).toBe(401);
    const second = await api.createToken({ name: 'Revoked' });
    await fetch(`${base}/api/v1/api-tokens/${second.id}`, {
      method: 'DELETE',
      headers: api.session,
    });
    expect((await call(second.token, 'GET', '/state')).status).toBe(401);
  });

  it('limits a token to 120 calls a minute', async () => {
    const { token } = await api.createToken({ name: 'Busy' });
    for (let i = 0; i < 120; i++) expect((await call(token, 'GET', '/goals')).status).toBe(200);
    const limited = await call(token, 'GET', '/goals');
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
