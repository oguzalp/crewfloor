import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { mcpTestsEnabled, startApiProcess } from './fixtures/mcp-api';

type Who = 'owner' | 'admin' | 'member' | 'viewer';

/** The real API process (#66): the role check, audit hook and token ownership as deployed. */
describe.skipIf(!mcpTestsEnabled)('roles and audit', () => {
  let api: Awaited<ReturnType<typeof startApiProcess>>;
  let sql: any;
  let auth: typeof import('../apps/api/src/auth');
  const cookies = {} as Record<Who, string>;
  const ids = {} as Record<Who, string>;
  const password = 'role test password 1';
  const suffix = Date.now().toString(36);

  const call = (who: Who | null, path: string, init: { method?: string; body?: object } = {}) =>
    fetch(`${api.base}/api/v1${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        ...(who && { cookie: cookies[who] }),
      },
      ...(init.body && { body: JSON.stringify(init.body) }),
    });
  const status = async (who: Who, path: string, init: { method?: string; body?: object } = {}) =>
    (await call(who, path, init)).status;
  const auditRows = (userId: string) =>
    sql`SELECT * FROM audit_log WHERE user_id=${userId} ORDER BY id`;
  // The audit row is written once the response has finished, so give it a moment.
  const settle = () => new Promise((r) => setTimeout(r, 300));
  const mcp = (token: string, body: object) =>
    fetch(`${api.base}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }),
    });
  const insertToken = async (userId: string | null, scopes: string[]) => {
    const { mintApiToken } = await import('../apps/api/src/api-tokens');
    const { token, hash, prefix } = mintApiToken();
    await sql`INSERT INTO api_tokens(name,token_hash,prefix,scopes,user_id)
      VALUES('t',${hash},${prefix},${scopes},${userId})`;
    return token;
  };

  beforeAll(async () => {
    api = await startApiProcess();
    sql = api.sql;
    auth = await import('../apps/api/src/auth');
    await sql`DELETE FROM users`;
  });
  afterAll(async () => {
    // Later suites sign in through scripts/sign-in.mjs, which sets up its own account.
    await sql`DELETE FROM users`;
    await api.stop();
  });

  it('upgrades in place: the one account becomes owner, its session and data stay', async () => {
    const { migrate, rollback } = await import('../apps/api/src/migrate');
    await rollback(43);
    expect((await sql`SELECT to_regclass('memberships') AS t`)[0].t).toBeNull();
    const [user] = await sql`INSERT INTO users(username,password_hash)
      VALUES(${`owner-${suffix}`},${await auth.hashPassword(password)}) RETURNING id`;
    ids.owner = user.id;
    const session = randomBytes(32).toString('base64url');
    await sql`INSERT INTO auth_sessions(id,user_id,expires_at)
      VALUES(${auth.hashToken(session)},${user.id},now() + interval '1 day')`;
    cookies.owner = `cf_session=${session}`;
    const ownerless = await insertToken(null, ['read']);
    await sql`INSERT INTO projects(id,name,path) VALUES(${randomUUID()},'roles-upgrade',${`/test/roles-${suffix}`})`;
    const tables = (
      await sql`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'schema_migrations'`
    )
      .map((x: any) => x.tablename as string)
      // 0068 (#106) adds a `batchHoldLabels` setting to an install that has data: added, not lost.
      .filter((t: string) => t !== 'settings');
    const counts = async () =>
      Promise.all(
        tables.map(async (t: string) => (await sql`SELECT count(*)::int AS n FROM ${sql(t)}`)[0].n),
      );
    const before = await counts();

    await migrate();
    expect(await counts()).toEqual(before);
    expect(await sql`SELECT role FROM memberships WHERE user_id=${user.id}`).toEqual([
      { role: 'owner' },
    ]);
    expect(
      (await sql`SELECT user_id FROM api_tokens WHERE prefix=${ownerless.slice(0, 12)}`)[0].user_id,
    ).toBe(user.id);
    expect(await status('owner', '/state')).toBe(200);
    const me = await (await call('owner', '/auth/status')).json();
    expect(me.user).toMatchObject({ id: user.id, role: 'owner' });
  });

  it('signs in a user of each role', async () => {
    const [ws] = await sql`SELECT id FROM workspaces`;
    const hash = await auth.hashPassword(password);
    for (const role of ['admin', 'member', 'viewer'] as const) {
      const username = `${role}-${suffix}`;
      const [user] = await sql`INSERT INTO users(username,password_hash)
        VALUES(${username},${hash}) RETURNING id`;
      await sql`INSERT INTO memberships(workspace_id,user_id,role) VALUES(${ws.id},${user.id},${role})`;
      ids[role] = user.id;
      const res = await call(null, '/auth/login', { body: { username, password } });
      expect(res.status).toBe(200);
      cookies[role] = res.headers.get('set-cookie')!.split(';')[0];
    }
    for (const who of ['owner', 'admin', 'member', 'viewer'] as const)
      expect(await status(who, '/state')).toBe(200);
  });

  it('refuses each tier below the role it needs', async () => {
    const restore = { body: { file: 'x.dump', confirm: 'RESTORE' } };
    const concurrency = { method: 'PUT', body: { maxRuns: 2 } };
    // Viewer: a member, an admin and an owner write.
    expect(await status('viewer', '/tasks', { body: { title: 'no' } })).toBe(403);
    expect(await status('viewer', '/settings/concurrency', concurrency)).toBe(403);
    expect(await status('viewer', '/settings/restore', restore)).toBe(403);
    const refused = await (await call('viewer', '/tasks', { body: { title: 'no' } })).json();
    expect(refused.error).toBe('Your role (viewer) cannot do this');
    // Member: refused on admin, allowed on member.
    expect(await status('member', '/settings/concurrency', concurrency)).toBe(403);
    expect(await status('member', '/tasks', { body: { title: `member task ${suffix}` } })).toBe(
      201,
    );
    // Admin: refused on owner (case and slash variants too), allowed on admin.
    expect(await status('admin', '/settings/restore', restore)).toBe(403);
    expect(await status('admin', '/Settings/Restore/', restore)).toBe(403);
    expect(await status('admin', '/settings/concurrency', concurrency)).toBe(200);
    // Owner: past the role check on restore (the runner is offline here), allowed on admin.
    expect(await status('owner', '/settings/restore', restore)).not.toBe(403);
    expect(await status('owner', '/settings/concurrency', concurrency)).toBe(200);
    // Every role manages its own sign-in.
    expect(await status('viewer', '/auth/sessions')).toBe(200);
  });

  it('audits a successful write once, without body or query, and never a refusal or the runner', async () => {
    const before = await auditRows(ids.member);
    const title = `audited ${suffix} secret-body-text`;
    expect(await status('member', '/tasks?note=secret-query', { body: { title } })).toBe(201);
    expect(await status('member', '/settings/concurrency', { method: 'PUT', body: {} })).toBe(403);
    expect(await status('member', '/tasks', { body: {} })).toBe(400);
    const runner = await fetch(`${api.base}/api/v1/runner/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${api.runnerToken}`, 'content-type': 'application/json' },
      body: '[]',
    });
    expect(runner.status).toBe(200);
    await settle();
    const added = (await auditRows(ids.member)).slice(before.length);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      username: `member-${suffix}`,
      method: 'POST',
      path: '/api/v1/tasks',
      status: 201,
    });
    expect(JSON.stringify(added)).not.toContain('secret');
    expect(await sql`SELECT 1 FROM audit_log WHERE path LIKE '%/runner/%'`).toHaveLength(0);
  });

  it('lists the audit log for admin and owner only, newest first with a cursor', async () => {
    expect(await status('member', '/audit')).toBe(403);
    expect(await status('viewer', '/audit')).toBe(403);
    expect(await status('admin', '/audit')).toBe(200);
    const all = await (await call('owner', '/audit')).json();
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(all.map((x: any) => x.id)).toEqual([...all.map((x: any) => x.id)].sort((a, b) => b - a));
    const page = await (await call('owner', `/audit?before=${all[0].id}&limit=1`)).json();
    expect(page).toEqual([all[1]]);
    expect(await status('owner', '/audit?limit=500')).toBe(400);
  });

  it('keeps personal tokens to their owner and caps a viewer token at read', async () => {
    const mine = await (await call('member', '/api-tokens', { body: { name: 'member' } })).json();
    const theirs = await (await call('owner', '/api-tokens', { body: { name: 'owner' } })).json();
    const listed = await (await call('member', '/api-tokens')).json();
    expect(listed.map((x: any) => x.id)).toEqual([mine.id]);
    expect(await status('member', `/api-tokens/${theirs.id}`, { method: 'DELETE' })).toBe(404);
    expect(await status('member', `/api-tokens/${mine.id}`, { method: 'DELETE' })).toBe(200);
    expect(await status('viewer', '/api-tokens', { body: { name: 'viewer' } })).toBe(403);

    const viewerToken = await insertToken(ids.viewer, ['read', 'tasks:write', 'runs:write']);
    const list = await (await mcp(viewerToken, { method: 'tools/list', params: {} })).text();
    expect(list).toContain('list_tasks');
    expect(list).not.toContain('create_task');
    const forced = await (
      await mcp(viewerToken, {
        method: 'tools/call',
        params: { name: 'create_task', arguments: { title: 'viewer write' } },
      })
    ).text();
    expect(forced).toContain('"error"');
    expect(await sql`SELECT 1 FROM tasks WHERE title='viewer write'`).toHaveLength(0);
  });

  it('refuses a token whose user lost the membership or was deleted', async () => {
    const [ws] = await sql`SELECT id FROM workspaces`;
    const [user] = await sql`INSERT INTO users(username,password_hash)
      VALUES(${`gone-${suffix}`},'x') RETURNING id`;
    await sql`INSERT INTO memberships(workspace_id,user_id,role) VALUES(${ws.id},${user.id},'member')`;
    const token = await insertToken(user.id, ['read']);
    expect((await mcp(token, { method: 'ping' })).status).toBe(200);
    await sql`DELETE FROM memberships WHERE user_id=${user.id}`;
    expect((await mcp(token, { method: 'ping' })).status).toBe(401);
    await sql`DELETE FROM users WHERE id=${user.id}`;
    expect((await mcp(token, { method: 'ping' })).status).toBe(401);
  });
});
