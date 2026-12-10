import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mcpTestsEnabled, startApiProcess } from './fixtures/mcp-api';

/** The public demo (docs/DEPLOYMENT.md, "Public demo") on the real API process. */
describe.skipIf(!mcpTestsEnabled)('public demo: shared read-only guest', () => {
  let api: Awaited<ReturnType<typeof startApiProcess>>;
  let sql: any;
  const headers = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
  const call = (path: string, init: { method?: string; cookie?: string; body?: object } = {}) =>
    fetch(`${api.base}/api/v1${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: { ...headers, ...(init.cookie && { cookie: init.cookie }) },
      ...(init.body && { body: JSON.stringify(init.body) }),
    });
  const visit = async () => {
    const res = await call('/auth/status');
    return { body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };

  beforeAll(async () => {
    api = await startApiProcess({ CREWFLOOR_DEMO: 'true' });
    sql = api.sql;
    await sql`DELETE FROM users`;
  });
  afterAll(async () => {
    await sql`DELETE FROM users`;
    await api.stop();
  });

  it('signs nobody in before the simulator has created the guest', async () => {
    const { body, cookie } = await visit();
    expect(body).toEqual({ setupRequired: true, demo: true });
    expect(cookie).toBeUndefined();
  });

  it('signs a visitor in as the guest viewer, who may read but not write', async () => {
    const { DemoClient } = await import('../apps/api/src/demo/driver');
    await new DemoClient(api.base).setUp(api.appToken);
    const first = await visit();
    expect(first.body).toMatchObject({ demo: true, user: { username: 'guest', role: 'viewer' } });
    expect(first.cookie).toMatch(/^cf_session=/);
    const cookie = first.cookie!;
    expect((await call('/state', { cookie })).status).toBe(200);

    for (const [path, body] of [
      ['/tasks', { title: 'Visitor task' }],
      ['/auth/password', { currentPassword: 'x', newPassword: 'a new password 1' }],
      ['/auth/sessions/revoke-others', {}],
    ] as const) {
      const res = await call(path, { cookie, body });
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe('This is a read-only demo');
    }

    // Another visitor's browser is not listed to this one.
    await visit();
    const sessions = await (await call('/auth/sessions', { cookie })).json();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].current).toBe(true);

    expect((await call('/auth/logout', { cookie, body: {} })).status).toBe(200);
    expect((await call('/state', { cookie })).status).toBe(401);
  });

  it('never signs a visitor in as a guest that can write', async () => {
    await sql`UPDATE memberships SET role = 'member'
      WHERE user_id = (SELECT id FROM users WHERE username = 'guest')`;
    const { body, cookie } = await visit();
    expect(body.user).toBeUndefined();
    expect(cookie).toBeUndefined();
  });

  it('refuses to reset a database whose name lacks "demo"', async () => {
    const { resetDatabase } = await import('../apps/api/src/demo/reset');
    await expect(resetDatabase()).rejects.toThrow(/must contain "demo"/);
  });
});
