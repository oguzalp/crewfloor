import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto, { randomUUID } from 'node:crypto';
import { sealSecret, type ConnectionTestCommand } from '../packages/shared/src/index';
import { testConnection } from '../apps/runner/src/connection-test';

// Deliberately outside redact()'s patterns, so only "never sent back" can make this pass.
const SECRET = 'crewfloor-test-sentinel-8Rk2Vw';
const REF = 'CREWFLOOR_CONNECTION_TEST_KEY';
type Kind = ConnectionTestCommand['kind'];
const command = (
  kind: Kind,
  extra: Partial<ConnectionTestCommand> = {},
): ConnectionTestCommand => ({
  connectionId: randomUUID(),
  name: 'Test',
  kind,
  credentialRef: REF,
  baseUrl: null,
  jira: null,
  ...extra,
});
type Call = { url: string; init: RequestInit };
const fake = (status: number, body: unknown, headers: Record<string, string> = {}) => {
  const calls: Call[] = [];
  const request = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers,
    });
  }) as unknown as typeof fetch;
  return { calls, request };
};
const header = (call: Call, name: string) => new Headers(call.init.headers).get(name);

beforeAll(() => {
  process.env[REF] = SECRET;
});
afterAll(() => {
  delete process.env[REF];
});

describe('Test connection per provider', () => {
  const cases: [Kind, string, unknown, string, Partial<ConnectionTestCommand>?][] = [
    ['github_token', 'https://api.github.com/user', { login: 'octo' }, 'octo'],
    ['gitlab_token', 'https://gitlab.com/api/v4/user', { username: 'ada' }, '@ada'],
    [
      'bitbucket_token',
      'https://api.bitbucket.org/2.0/repositories?role=member&pagelen=1',
      { values: [{ full_name: 'acme/app' }] },
      'sees acme',
    ],
    [
      'gitlab_token',
      'https://git.acme.io/api/v4/user',
      { username: 'project_7_bot', name: 'Crewfloor' },
      '@project_7_bot · Crewfloor',
      { baseUrl: 'https://git.acme.io/' },
    ],
    [
      'linear_key',
      'https://api.linear.app/graphql',
      { data: { viewer: { name: 'Ada', email: 'ada@example.com' } } },
      'Ada · ada@example.com',
    ],
    [
      'jira_token',
      'https://acme.atlassian.net/rest/api/3/myself',
      { displayName: 'Grace' },
      'Grace',
      { jira: { site: 'acme.atlassian.net', email: 'grace@example.com' } },
    ],
    [
      'asana_token',
      'https://app.asana.com/api/1.0/users/me',
      { data: { name: 'Lin', email: 'lin@example.com' } },
      'Lin · lin@example.com',
    ],
    [
      'notion_token',
      'https://api.notion.com/v1/users/me',
      { name: 'Crewfloor', bot: { workspace_name: 'Acme' } },
      'Crewfloor · Acme',
    ],
    ['anthropic_key', 'https://api.anthropic.com/v1/models?limit=1', { data: [] }, 'Key accepted'],
    [
      'openrouter_key',
      'https://openrouter.ai/api/v1/key',
      { data: { limit: null } },
      'Key accepted',
    ],
  ];
  it.each(cases)('%s asks %s and shows the account', async (kind, url, body, label, extra) => {
    const { calls, request } = fake(200, body);
    expect(await testConnection(command(kind, extra), request)).toEqual({
      accountLabel: label,
      error: null,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(url);
    expect(calls[0].init.redirect).toBe('manual');
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
  });
  it.each(cases)('%s reports a rejected key in one line without the key', async (kind, ...rest) => {
    const { request } = fake(401, `{"message":"bad token ${SECRET}"}`);
    const result = await testConnection(command(kind, rest[3]), request);
    expect(result.accountLabel).toBeNull();
    expect(result.error).toMatch(/rejected the key \(HTTP 401\)$/);
    expect(result.error).not.toContain(SECRET);
  });

  it('sends each provider its own auth header', async () => {
    const auth = async (kind: Kind, name: string, extra?: Partial<ConnectionTestCommand>) => {
      const { calls, request } = fake(200, {});
      await testConnection(command(kind, extra), request);
      return header(calls[0], name);
    };
    expect(await auth('github_token', 'authorization')).toBe(`Bearer ${SECRET}`);
    expect(await auth('gitlab_token', 'private-token')).toBe(SECRET);
    expect(await auth('bitbucket_token', 'authorization')).toBe(`Bearer ${SECRET}`);
    expect(await auth('linear_key', 'authorization')).toBe(SECRET);
    expect(await auth('anthropic_key', 'x-api-key')).toBe(SECRET);
    expect(await auth('notion_token', 'notion-version')).toBe('2022-06-28');
    const jira = { site: 'acme.atlassian.net', email: 'g@example.com' };
    expect(await auth('jira_token', 'authorization', { jira })).toBe(
      `Basic ${Buffer.from(`g@example.com:${SECRET}`).toString('base64')}`,
    );
  });
  it('appends GitHub scopes only when GitHub sends them', async () => {
    const scoped = fake(200, { login: 'octo' }, { 'x-oauth-scopes': 'repo, read:org' });
    expect((await testConnection(command('github_token'), scoped.request)).accountLabel).toBe(
      'octo · scopes: repo, read:org',
    );
  });
  it('uses an OpenRouter base URL, as runs do', async () => {
    const { calls, request } = fake(200, { data: {} });
    await testConnection(
      command('openrouter_key', { baseUrl: 'https://proxy.example/api/' }),
      request,
    );
    expect(calls[0].url).toBe('https://proxy.example/api/v1/key');
  });
});

describe('Test connection failures', () => {
  it('asks for a Jira task source before calling Jira', async () => {
    const { calls, request } = fake(200, {});
    const result = await testConnection(command('jira_token'), request);
    expect(result.error).toMatch(/^Add a Jira task source first/);
    expect(calls).toHaveLength(0);
  });
  it('names a missing host variable without calling the provider', async () => {
    const { calls, request } = fake(200, {});
    const result = await testConnection(
      command('github_token', { credentialRef: 'NOPE_UNSET' }),
      request,
    );
    expect(result.error).toBe('Connection "Test" is not configured on this host');
    expect(calls).toHaveLength(0);
  });
  it('does not follow a redirect and never quotes a provider body', async () => {
    const { request } = fake(302, `moved ${SECRET}`, { location: 'https://elsewhere.example' });
    const result = await testConnection(command('asana_token'), request);
    expect(result.error).toBe('Asana answered HTTP 302');
    const server = fake(500, `oops ${SECRET}`);
    expect((await testConnection(command('notion_token'), server.request)).error).toBe(
      'Notion answered HTTP 500',
    );
  });
  it('reports an unexpected reply and a network failure in one line without the key', async () => {
    const odd = fake(200, { nobody: true });
    expect((await testConnection(command('github_token'), odd.request)).error).toMatch(
      /^GitHub sent an unexpected user: login/,
    );
    const offline = (async () => {
      throw new Error(`connect ECONNREFUSED with ${SECRET}\nsecond line`);
    }) as unknown as typeof fetch;
    const result = await testConnection(command('linear_key'), offline);
    expect(result.error).toBe(
      'Linear request who am I failed: connect ECONNREFUSED with [REDACTED]',
    );
  });
  it('opens a sealed key with the runner key', async () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    process.env.CREWFLOOR_RUNNER_KEY = JSON.stringify(privateKey.export({ format: 'jwk' }));
    const { runnerKey } = await import('../apps/runner/src/runner-key');
    const key = runnerKey();
    const sealed = await sealSecret(SECRET, key);
    const { calls, request } = fake(200, { login: 'octo' });
    const sealedCommand = command('github_token', {
      credentialRef: null,
      sealed,
      keyId: key.keyId,
    });
    expect((await testConnection(sealedCommand, request)).accountLabel).toBe('octo');
    expect(header(calls[0], 'authorization')).toBe(`Bearer ${SECRET}`);
    const stale = await testConnection({ ...sealedCommand, keyId: '0000000000000000' }, request);
    expect(stale.error).toMatch(/Re-enter the key in Settings › Connections$/);
    delete process.env.CREWFLOOR_RUNNER_KEY;
  });
});
