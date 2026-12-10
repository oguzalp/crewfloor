import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mcpTestsEnabled, startApiProcess } from './fixtures/mcp-api';

/** The real API process (#66, 66b): invite links, member changes and the last-owner guard. */
describe.skipIf(!mcpTestsEnabled)('members and invites', () => {
  let api: Awaited<ReturnType<typeof startApiProcess>>;
  let sql: any;
  let owner = '';
  let ownerId = '';
  const password = 'members test password 1';
  const suffix = Date.now().toString(36);

  const call = (
    cookie: string | null,
    path: string,
    init: { method?: string; body?: object } = {},
  ) =>
    fetch(`${api.base}/api/v1${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        ...(cookie && { cookie }),
      },
      ...(init.body && { body: JSON.stringify(init.body) }),
    });
  const invite = async (role: string) => {
    const res = await call(owner, '/invites', { body: { role } });
    expect(res.status).toBe(201);
    const created = await res.json();
    return { ...created, token: created.link.split('/invite/')[1] as string };
  };
  const accept = (token: string, username: string) =>
    call(null, `/auth/invite/${token}`, { body: { username, password } });
  const join = async (role: string, name: string) => {
    const res = await accept((await invite(role)).token, `${name}-${suffix}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    return { id: body.user.id as string, cookie: res.headers.get('set-cookie')!.split(';')[0] };
  };

  beforeAll(async () => {
    api = await startApiProcess();
    sql = api.sql;
    await sql`DELETE FROM users`;
    const res = await call(null, '/auth/setup', {
      body: { appToken: api.appToken, username: `owner-${suffix}`, password },
    });
    owner = res.headers.get('set-cookie')!.split(';')[0];
    ownerId = (await res.json()).user.id;
  });
  afterAll(async () => {
    // Later suites sign in through scripts/sign-in.mjs, which sets up its own account.
    await sql`DELETE FROM users`;
    await api.stop();
  });

  it('accepts an invite once: signed in with the invited role, token stored hashed', async () => {
    const created = await invite('viewer');
    expect(created.link).toMatch(/\/invite\/[\w-]{43}$/);
    expect(await sql`SELECT 1 FROM invites WHERE token_hash=${created.token}`).toHaveLength(0);
    expect(await (await call(null, `/auth/invite/${created.token}`)).json()).toEqual({
      role: 'viewer',
    });
    const res = await accept(created.token, `viewer-${suffix}`);
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')!.split(';')[0];
    const me = await (await call(cookie, '/auth/status')).json();
    expect(me.user).toMatchObject({ username: `viewer-${suffix}`, role: 'viewer' });
    expect((await call(cookie, '/state')).status).toBe(200);
    expect((await call(cookie, '/tasks', { body: { title: 'no' } })).status).toBe(403);
    // Used: the link is dead and creates nobody.
    expect((await call(null, `/auth/invite/${created.token}`)).status).toBe(404);
    expect((await accept(created.token, `again-${suffix}`)).status).toBe(404);
    expect(await sql`SELECT 1 FROM users WHERE username=${`again-${suffix}`}`).toHaveLength(0);
    // Neither the invite nor the accept is audited, so no token reaches audit_log.
    expect(
      await sql`SELECT 1 FROM audit_log WHERE path LIKE ${'%' + created.token + '%'}`,
    ).toHaveLength(0);
  });

  it('refuses expired, revoked and unknown invites, and an invite for owner', async () => {
    const expired = await invite('member');
    await sql`UPDATE invites SET expires_at=now() - interval '1 second' WHERE id=${expired.id}`;
    expect((await accept(expired.token, `expired-${suffix}`)).status).toBe(404);
    const revoked = await invite('member');
    expect((await call(owner, '/invites')).status).toBe(200);
    const open = await (await call(owner, '/invites')).json();
    expect(open.map((x: any) => x.id)).toContain(revoked.id);
    expect(open.map((x: any) => x.id)).not.toContain(expired.id);
    expect(JSON.stringify(open)).not.toContain(revoked.token);
    expect((await call(owner, `/invites/${revoked.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await accept(revoked.token, `revoked-${suffix}`)).status).toBe(404);
    expect((await accept('x'.repeat(43), `unknown-${suffix}`)).status).toBe(404);
    expect((await call(owner, '/invites', { body: { role: 'owner' } })).status).toBe(400);
    expect(
      await sql`SELECT 1 FROM users WHERE username LIKE ${'%-' + suffix} AND username ~ '^(expired|revoked|unknown)'`,
    ).toHaveLength(0);
  });

  it('creates one user from two concurrent accepts of one invite', async () => {
    const { token } = await invite('member');
    const results = await Promise.all([
      accept(token, `race-a-${suffix}`),
      accept(token, `race-b-${suffix}`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
    expect(await sql`SELECT 1 FROM users WHERE username LIKE ${'race-%-' + suffix}`).toHaveLength(
      1,
    );
  });

  it('answers 409 for a taken username and keeps the invite open', async () => {
    const { token } = await invite('member');
    expect((await accept(token, `owner-${suffix}`)).status).toBe(409);
    expect((await call(null, `/auth/invite/${token}`)).status).toBe(200);
  });

  it('keeps members and invites to the owner, reads included', async () => {
    const admin = await join('admin', 'admin');
    for (const [path, method] of [
      ['/members', 'GET'],
      ['/invites', 'GET'],
      ['/invites', 'POST'],
      [`/members/${ownerId}`, 'PATCH'],
    ] as const)
      expect(
        (
          await call(admin.cookie, path, {
            method,
            body: method === 'GET' ? undefined : { role: 'viewer' },
          })
        ).status,
        `${method} ${path}`,
      ).toBe(403);
    const members = await (await call(owner, '/members')).json();
    expect(members.find((m: any) => m.id === admin.id)).toMatchObject({ role: 'admin' });
  });

  it('never leaves the workspace without an owner', async () => {
    expect(
      (await call(owner, `/members/${ownerId}`, { method: 'PATCH', body: { role: 'admin' } }))
        .status,
    ).toBe(409);
    expect((await call(owner, `/members/${ownerId}`, { method: 'DELETE' })).status).toBe(409);
    // Two owners demoting each other at once: one wins; the other is no longer an owner (403).
    const second = await join('member', 'second');
    expect(
      (await call(owner, `/members/${second.id}`, { method: 'PATCH', body: { role: 'owner' } }))
        .status,
    ).toBe(200);
    const statuses = await Promise.all([
      call(owner, `/members/${second.id}`, { method: 'PATCH', body: { role: 'member' } }),
      call(second.cookie, `/members/${ownerId}`, { method: 'PATCH', body: { role: 'member' } }),
    ]);
    expect(statuses.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(await sql`SELECT 1 FROM memberships WHERE role='owner'`).toHaveLength(1);
    // Restore: the original account is owner again for the tests below.
    const [left] = await sql`SELECT user_id FROM memberships WHERE role='owner'`;
    if (left.user_id !== ownerId)
      await sql`UPDATE memberships SET role='owner' WHERE user_id=${ownerId}`;
  });

  it('removes a member: account, sessions and tokens gone, next request 401', async () => {
    const member = await join('member', 'removed');
    await call(member.cookie, '/api-tokens', { body: { name: 'removed' } });
    expect((await call(member.cookie, '/state')).status).toBe(200);
    expect((await call(owner, `/members/${member.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await call(member.cookie, '/state')).status).toBe(401);
    expect(await sql`SELECT 1 FROM api_tokens WHERE user_id=${member.id}`).toHaveLength(0);
    expect((await call(owner, `/members/${member.id}`, { method: 'DELETE' })).status).toBe(404);
  });
});
