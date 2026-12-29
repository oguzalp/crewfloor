import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mcpTestsEnabled, startApiProcess } from './fixtures/mcp-api';

/** The real API process (#135): cookies, CSRF rule, rate limits and the setup race are all real. */
describe.skipIf(!mcpTestsEnabled)('local account and sessions', () => {
  let api: Awaited<ReturnType<typeof startApiProcess>>;
  let sql: any;
  const username = `owner-${Date.now().toString(36)}`;
  const password = 'first password 1';
  const same = { 'sec-fetch-site': 'same-origin' };
  const json = { 'content-type': 'application/json' };

  const call = (path: string, init: { method?: string; cookie?: string; body?: object } = {}) =>
    fetch(`${api.base}/api/v1${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: { ...json, ...same, ...(init.cookie && { cookie: init.cookie }) },
      ...(init.body && { body: JSON.stringify(init.body) }),
    });
  const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0];
  const login = async (pw = password) => {
    const res = await call('/auth/login', { body: { username, password: pw } });
    expect(res.status).toBe(200);
    return cookieOf(res);
  };
  const stateStatus = async (cookie: string) => (await call('/state', { cookie })).status;

  beforeAll(async () => {
    api = await startApiProcess();
    sql = api.sql;
    await sql`DELETE FROM users`;
  });
  afterAll(async () => {
    // Later suites sign in through scripts/sign-in.mjs, which sets up its own account.
    await sql`DELETE FROM users`;
    await api.stop();
  });

  it('sets up once: wrong APP_TOKEN refused, two concurrent setups have one winner', async () => {
    expect(await (await call('/auth/status')).json()).toEqual({ setupRequired: true });
    const wrong = await call('/auth/setup', { body: { appToken: 'nope', username, password } });
    expect(wrong.status).toBe(401);
    const body = { appToken: api.appToken, username, password };
    const both = await Promise.all([
      call('/auth/setup', { body }),
      call('/auth/setup', { body: { ...body, username: `${username}-b` } }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const cookie = cookieOf(both.find((r) => r.status === 200)!);
    expect(await stateStatus(cookie)).toBe(200);
    expect((await call('/auth/setup', { body })).status).toBe(409);
    const status = await (await call('/auth/status', { cookie })).json();
    expect(status.setupRequired).toBe(false);
    if (status.user.username !== username) {
      // The other setup won the race; continue with this name.
      await sql`UPDATE users SET username=${username}`;
    }
  });

  it('stores only an argon2id hash and the SHA-256 of the session token', async () => {
    const cookie = await login();
    const token = cookie.split('=')[1];
    const [user] = await sql`SELECT password_hash FROM users WHERE username=${username}`;
    expect(user.password_hash).toMatch(/^\$argon2id\$/);
    expect(user.password_hash).not.toContain(password);
    const sha = createHash('sha256').update(token).digest('hex');
    expect(await sql`SELECT 1 FROM auth_sessions WHERE id=${sha}`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM auth_sessions WHERE id=${token}`).toHaveLength(0);
  });

  it('answers a wrong password and an unknown user alike, and locks a username after 5 failures', async () => {
    const wrong = await call('/auth/login', { body: { username, password: 'wrong password 1' } });
    const unknown = await call('/auth/login', { body: { username: 'nobody-x', password } });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect((await wrong.json()).error).toBe((await unknown.json()).error);
    const target = `locked-${randomUUID().slice(0, 8)}`;
    for (let i = 0; i < 5; i++)
      expect((await call('/auth/login', { body: { username: target, password } })).status).toBe(
        401,
      );
    expect((await call('/auth/login', { body: { username: target, password } })).status).toBe(429);
  });

  it('keeps the GitHub App setup, with its one-time state, out of /state', async () => {
    await sql`INSERT INTO settings (key, value) VALUES ('githubAppSetup', ${sql.json({ state: 'one-time' })})
      ON CONFLICT (key) DO UPDATE SET value=excluded.value`;
    try {
      const res = await call('/state', { cookie: await login() });
      expect(res.status).toBe(200);
      expect((await res.json()).settings).not.toHaveProperty('githubAppSetup');
    } finally {
      await sql`DELETE FROM settings WHERE key='githubAppSetup'`;
    }
  });

  it('refuses a cookie write without Origin or Sec-Fetch-Site; runner bearer routes unaffected', async () => {
    const cookie = await login();
    const bare = await fetch(`${api.base}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(bare.status).toBe(403);
    const withOrigin = await fetch(`${api.base}/api/v1/tasks`, {
      method: 'POST',
      headers: { cookie, ...json, origin: 'http://127.0.0.1:4311' },
      body: JSON.stringify({}),
    });
    expect(withOrigin.status).toBe(400);
    const runner = await fetch(`${api.base}/api/v1/runner/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${api.runnerToken}`, ...json },
      body: '[]',
    });
    expect(runner.status).toBe(200);
  });

  it('logout and revoke end the affected session on its next request', async () => {
    const a = await login();
    const b = await login();
    const listed = await (await call('/auth/sessions', { cookie: a })).json();
    expect(listed.filter((x: any) => x.current)).toHaveLength(1);
    const other = listed.find((x: any) => !x.current && x.id === hashOf(b));
    expect(other).toBeTruthy();
    expect((await call(`/auth/sessions/${other.id}`, { method: 'DELETE', cookie: a })).status).toBe(
      200,
    );
    expect(await stateStatus(b)).toBe(401);
    const c = await login();
    expect((await call('/auth/sessions/revoke-others', { cookie: a, body: {} })).status).toBe(200);
    expect(await stateStatus(c)).toBe(401);
    expect((await call('/auth/logout', { cookie: a, body: {} })).status).toBe(200);
    expect(await stateStatus(a)).toBe(401);
  });

  it('a password change keeps the current session and ends the others', async () => {
    const a = await login();
    const b = await login();
    const wrong = await call('/auth/password', {
      cookie: a,
      body: { currentPassword: 'not it at all', newPassword: 'second password 2' },
    });
    expect(wrong.status).toBe(400);
    const changed = await call('/auth/password', {
      cookie: a,
      body: { currentPassword: password, newPassword: 'second password 2' },
    });
    expect(changed.status).toBe(200);
    expect(await stateStatus(a)).toBe(200);
    expect(await stateStatus(b)).toBe(401);
    expect((await call('/auth/login', { body: { username, password } })).status).toBe(401);
    await login('second password 2');
  });

  it('pnpm auth:reset-password sets a new password and ends every session', async () => {
    const a = await login('second password 2');
    const reset = spawnSync('node_modules/.bin/tsx', ['src/reset-password.ts', username], {
      cwd: new URL('../apps/api/', import.meta.url).pathname,
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
      input: 'third password 3\nthird password 3\n',
      encoding: 'utf8',
    });
    expect(reset.status, reset.stderr).toBe(0);
    expect(await stateStatus(a)).toBe(401);
    await login('third password 3');
  });

  it('ignores the old signed cookie and upgrades with no data loss (migration down and up)', async () => {
    expect(await stateStatus(`am_session=${Date.now()}.abc`)).toBe(401);
    const { migrate, rollback } = await import('../apps/api/src/migrate');
    const projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'auth-upgrade',${'/test/' + projectId})`;
    await rollback(32);
    expect((await sql`SELECT to_regclass('users') AS t`)[0].t).toBeNull();
    await migrate();
    expect(await sql`SELECT 1 FROM projects WHERE id=${projectId}`).toHaveLength(1);
    expect(await (await call('/auth/status')).json()).toEqual({ setupRequired: true });
  });

  const hashOf = (cookie: string) =>
    createHash('sha256').update(cookie.split('=')[1]).digest('hex');

  // Last: it also uses up this address's sign-ins for a minute.
  it('counts wrong passwords that arrive at the same time', async () => {
    const target = `burst-${randomUUID().slice(0, 8)}`;
    const statuses = await Promise.all(
      Array.from({ length: 12 }, async () => {
        const res = await call('/auth/login', { body: { username: target, password } });
        return res.status;
      }),
    );
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(5);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(7);
  });
});
