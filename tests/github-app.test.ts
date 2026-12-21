import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import type { CredentialCarrier } from '../packages/shared/src/index';
import { connectionSchema } from '../packages/shared/src/index';
import {
  appJwt,
  appRepositories,
  clearTokenCache,
  githubToken,
  installationToken,
  ISSUES_PERMISSIONS,
  MERGE_PERMISSIONS,
  revokeInstallationToken,
} from '../apps/runner/src/github-app';
import { testConnection } from '../apps/runner/src/connection-test';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
const REF = 'CREWFLOOR_TEST_GITHUB_APP_KEY';
const PAT_REF = 'CREWFLOOR_TEST_GITHUB_PAT';
const app: CredentialCarrier = { name: 'App', credentialRef: REF, kind: 'github_app', appId: '42' };
const NOW = Date.parse('2026-12-21T12:00:00Z');
const LATER = '2026-12-21T13:00:00Z';

type Call = { method: string; url: string; auth: string | null; body: unknown };
const fake = (routes: Record<string, { status?: number; body: unknown }>) => {
  const calls: Call[] = [];
  const request = (async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    const auth = new Headers(init.headers).get('authorization');
    calls.push({ method, url, auth, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const path = url.replace('https://api.github.com', '');
    const hit = routes[`${method} ${path}`] ?? { status: 404, body: { message: 'Not Found' } };
    const status = hit.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(hit.body), { status });
  }) as unknown as typeof fetch;
  return { calls, request };
};
const mint = (token: string) => ({ status: 201, body: { token, expires_at: LATER } });

beforeAll(() => {
  // As an env var: one line with literal \n, the way .env files hold a PEM.
  process.env[REF] = PEM.replace(/\n/g, '\\n');
  process.env[PAT_REF] = 'ghp_test';
});
afterAll(() => {
  delete process.env[REF];
  delete process.env[PAT_REF];
});
beforeEach(() => clearTokenCache());

describe('#8 GitHub App JWT', () => {
  it('signs RS256 with iss = App ID, backdated 60 s, 10 min lifetime', () => {
    const jwt = appJwt('42', PEM, NOW);
    const [head, body, sig] = jwt.split('.');
    expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
    expect(claims).toEqual({ iss: '42', iat: NOW / 1000 - 60, exp: NOW / 1000 + 540 });
    const ok = createVerify('RSA-SHA256')
      .update(`${head}.${body}`)
      .verify(publicKey, Buffer.from(sig, 'base64url'));
    expect(ok).toBe(true);
  });
});

describe('#8 installation tokens', () => {
  const routes = {
    'GET /repos/acme/web/installation': { body: { id: 7 } },
    'POST /app/installations/7/access_tokens': mint('ghs_one'),
  };

  it('mints a token for one repository with only the asked permissions', async () => {
    const { calls, request } = fake(routes);
    expect(await installationToken(app, 'acme/web', MERGE_PERMISSIONS, request, NOW)).toBe(
      'ghs_one',
    );
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.github.com/repos/acme/web/installation',
      'POST https://api.github.com/app/installations/7/access_tokens',
    ]);
    expect(calls[0].auth).toMatch(/^Bearer ey/);
    expect(calls[1].body).toEqual({ repositories: ['web'], permissions: MERGE_PERMISSIONS });
  });

  it('reuses a cached token until 5 minutes before expiry', async () => {
    const { calls, request } = fake(routes);
    await installationToken(app, 'acme/web', MERGE_PERMISSIONS, request, NOW);
    await installationToken(app, 'ACME/web', MERGE_PERMISSIONS, request, NOW + 50 * 60_000);
    expect(calls).toHaveLength(2);
    await installationToken(app, 'acme/web', MERGE_PERMISSIONS, request, NOW + 56 * 60_000);
    expect(calls).toHaveLength(4);
  });

  it('keeps tokens of different permissions apart', async () => {
    const { calls, request } = fake(routes);
    await installationToken(app, 'acme/web', MERGE_PERMISSIONS, request, NOW);
    await installationToken(app, 'acme/web', ISSUES_PERMISSIONS, request, NOW);
    expect(calls).toHaveLength(4);
  });

  it('says plainly when the App is not installed on the repository', async () => {
    const { request } = fake({});
    await expect(
      installationToken(app, 'acme/other', MERGE_PERMISSIONS, request, NOW),
    ).rejects.toThrow('The GitHub App is not installed on acme/other');
  });

  it('never follows a redirect', async () => {
    const { calls, request } = fake(routes);
    await installationToken(app, 'acme/web', MERGE_PERMISSIONS, request, NOW);
    expect(calls).toHaveLength(2);
    const seen: RequestInit[] = [];
    const spy = (async (url: string, init: RequestInit) => {
      seen.push(init);
      return request(url, init);
    }) as unknown as typeof fetch;
    clearTokenCache();
    await installationToken(app, 'acme/web', MERGE_PERMISSIONS, spy, NOW);
    expect(seen.every((i) => i.redirect === 'manual')).toBe(true);
  });

  it('refuses an App connection without an App ID', async () => {
    const { request } = fake(routes);
    await expect(
      installationToken({ ...app, appId: null }, 'acme/web', MERGE_PERMISSIONS, request, NOW),
    ).rejects.toThrow('has no GitHub App ID');
  });

  it('revokes a token and forgets it; a token already gone counts as revoked', async () => {
    const { calls, request } = fake({
      ...routes,
      'DELETE /installation/token': { status: 204, body: null },
    });
    const token = await installationToken(app, 'acme/web', MERGE_PERMISSIONS, request, NOW);
    await revokeInstallationToken(token, request);
    expect(calls[2]).toMatchObject({ method: 'DELETE', auth: 'Bearer ghs_one' });
    await installationToken(app, 'acme/web', MERGE_PERMISSIONS, request, NOW);
    expect(calls).toHaveLength(5);
    const gone = fake({ 'DELETE /installation/token': { status: 401, body: {} } });
    await expect(revokeInstallationToken('ghs_old', gone.request)).resolves.toBeUndefined();
  });
});

describe('#8 githubToken', () => {
  it('uses the PAT of a token connection and mints for an App', async () => {
    const { calls, request } = fake({
      'GET /repos/acme/web/installation': { body: { id: 7 } },
      'POST /app/installations/7/access_tokens': mint('ghs_two'),
    });
    const pat: CredentialCarrier = { name: 'PAT', credentialRef: PAT_REF, kind: 'github_token' };
    expect(await githubToken(pat, 'acme/web', MERGE_PERMISSIONS, request)).toBe('ghp_test');
    expect(calls).toHaveLength(0);
    expect(await githubToken(app, 'acme/web', MERGE_PERMISSIONS, request)).toBe('ghs_two');
    expect(await githubToken(null, 'acme/web', MERGE_PERMISSIONS, request)).toBeUndefined();
  });
});

describe('#8 appRepositories', () => {
  it('lists every installation’s repositories and revokes the listing tokens', async () => {
    const { calls, request } = fake({
      'GET /app/installations?per_page=100': { body: [{ id: 1 }, { id: 2 }] },
      'POST /app/installations/1/access_tokens': mint('ghs_a'),
      'POST /app/installations/2/access_tokens': mint('ghs_b'),
      'GET /installation/repositories?per_page=100': {
        body: { repositories: [{ full_name: 'acme/web' }] },
      },
      'DELETE /installation/token': { status: 204, body: null },
    });
    expect(await appRepositories(app, request)).toEqual(['acme/web', 'acme/web']);
    const deletes = calls.filter((c) => c.method === 'DELETE').map((c) => c.auth);
    expect(deletes).toEqual(['Bearer ghs_a', 'Bearer ghs_b']);
    const mints = calls.filter((c) => c.method === 'POST').map((c) => c.body);
    expect(mints).toEqual([
      { permissions: { metadata: 'read' } },
      { permissions: { metadata: 'read' } },
    ]);
  });
});

describe('#8 connection schema', () => {
  const base = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'App',
    credentialRef: REF,
    baseUrl: null,
  };
  it('needs an App ID for a GitHub App and none for other kinds', () => {
    const messages = (extra: object) =>
      (connectionSchema.safeParse({ ...base, ...extra }).error?.issues ?? []).map((i) => i.message);
    expect(messages({ kind: 'github_app', appId: null })).toContain(
      'A GitHub App connection needs its App ID',
    );
    expect(messages({ kind: 'github_token', appId: '42' })).toContain(
      'Only GitHub App connections have an App ID',
    );
    expect(messages({ kind: 'github_app', appId: '42' })).not.toContain(
      'A GitHub App connection needs its App ID',
    );
  });
});

describe('#8 Test connection for a GitHub App', () => {
  it('calls /app with the App JWT and names the bot and owner', async () => {
    const { calls, request } = fake({
      'GET /app': { body: { slug: 'crewfloor', owner: { login: 'acme' } } },
    });
    const result = await testConnection(
      {
        connectionId: '00000000-0000-4000-8000-000000000002',
        name: 'App',
        kind: 'github_app',
        credentialRef: REF,
        baseUrl: null,
        jira: null,
        appId: '42',
      },
      request,
    );
    expect(result.error ?? null).toBeNull();
    expect(result.accountLabel).toBe('crewfloor[bot] · acme');
    expect(calls[0].auth).toMatch(/^Bearer ey/);
    expect(JSON.stringify(result)).not.toContain('PRIVATE KEY');
  });
});
