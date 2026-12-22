import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto, { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CredentialCarrier } from '../packages/shared/src/index';

const CLOUD = '11111111-2222-3333-4444-555555555555';
const GATEWAY = `https://api.atlassian.com/ex/jira/${CLOUD}`;
const SITES = 'https://api.atlassian.com/oauth/token/accessible-resources';
const redirectUri = 'https://crewfloor.example.com/api/v1/oauth/callback/jira';
const config = { site: 'acme.atlassian.net', email: null, projectKey: 'ENG' };
const resources = [
  { id: CLOUD, url: 'https://acme.atlassian.net', name: 'acme', scopes: ['read:jira-work'] },
  // Confluence on another site: not a Jira site.
  {
    id: CLOUD.replace(/1/g, '9'),
    url: 'https://wiki.atlassian.net',
    name: 'wiki',
    scopes: ['read:confluence-content.all'],
  },
];
type Call = { url: string; auth: string | null; body: any };

describe('#9 Jira with an OAuth sign-in', () => {
  let state: string;
  let oauth: typeof import('../apps/runner/src/oauth');
  let jira: typeof import('../apps/runner/src/jira');
  beforeAll(async () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    vi.stubEnv('CREWFLOOR_RUNNER_KEY', JSON.stringify(privateKey.export({ format: 'jwk' })));
    vi.stubEnv('JIRA_OAUTH_CLIENT_ID', 'client-j');
    vi.stubEnv('JIRA_OAUTH_CLIENT_SECRET', 'jira-sentinel');
    oauth = await import('../apps/runner/src/oauth');
    jira = await import('../apps/runner/src/jira');
    const { runnerConfig } = await import('../apps/runner/src/config');
    state = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-jira-oauth-'));
    vi.spyOn(runnerConfig, 'state', 'get').mockReturnValue(state);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await fs.rm(state, { recursive: true, force: true });
  });

  const server = (answer: (url: string, body: any) => unknown) => {
    const calls: Call[] = [];
    const request = (async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, auth: new Headers(init.headers).get('authorization'), body });
      return Response.json(url === SITES ? resources : answer(url, body));
    }) as unknown as typeof fetch;
    return { calls, request };
  };

  it('signs in without PKCE, names the Jira site and rotates the refresh token', async () => {
    const attemptId = randomUUID();
    const started = await oauth.startOauth({ attemptId, provider: 'jira', redirectUri });
    if ('error' in started) throw new Error(started.error);
    const url = new URL(started.authorizeUrl);
    expect(url.origin + url.pathname).toBe('https://auth.atlassian.com/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-j',
      redirect_uri: redirectUri,
      response_type: 'code',
      state: started.state,
      audience: 'api.atlassian.com',
      scope: 'read:jira-work write:jira-work read:jira-user offline_access',
      prompt: 'consent',
    });

    let n = 0;
    const { calls, request } = server(() => {
      n++;
      return { access_token: `j-${n}`, refresh_token: `jr-${n}`, expires_in: n === 1 ? 60 : 3600 };
    });
    const command = { attemptId, provider: 'jira' as const, redirectUri, code: 'code-1' };
    const result = await oauth.exchangeOauth(command, request);
    if ('error' in result) throw new Error(result.error);
    expect(result.accountLabel).toBe('acme.atlassian.net');
    expect(calls[0]).toEqual({
      url: 'https://auth.atlassian.com/oauth/token',
      auth: null,
      body: {
        grant_type: 'authorization_code',
        code: 'code-1',
        redirect_uri: redirectUri,
        client_id: 'client-j',
        client_secret: 'jira-sentinel',
      },
    });
    const carrier: CredentialCarrier = {
      name: 'Jira acme',
      credentialRef: null,
      credentialSource: 'oauth',
      keyId: result.keyId,
      sealed: result.sealed,
    };
    expect(await oauth.connectionSecret(carrier, request)).toBe('Bearer j-2');
    expect(calls.at(-1)!.body).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'jr-1',
    });

    // Test connection names the sites; no task source is needed.
    const { testConnection } = await import('../apps/runner/src/connection-test');
    const test = {
      ...carrier,
      connectionId: randomUUID(),
      kind: 'jira_token' as const,
      baseUrl: null,
      jira: null,
    };
    expect(await testConnection(test, request)).toEqual({
      accountLabel: 'acme.atlassian.net',
      error: null,
    });
  });

  it("reads issues through Atlassian's gateway, links to the site, and asks for the site once", async () => {
    const issue = {
      id: '1',
      key: 'ENG-1',
      fields: { summary: 'One', status: { name: 'To Do', statusCategory: { key: 'new' } } },
    };
    const { calls, request } = server(() => ({ issues: [issue], isLast: true }));
    const source = jira.jiraTaskSource(config, 'Bearer j-1', request);
    const { tasks } = await source.search!('one', null);
    await source.search!('one', null);
    expect(tasks[0].url).toBe('https://acme.atlassian.net/browse/ENG-1');
    expect(calls.map((c) => c.url.split('?')[0])).toEqual([
      SITES,
      `${GATEWAY}/rest/api/3/search/jql`,
      `${GATEWAY}/rest/api/3/search/jql`,
    ]);
    expect(new Set(calls.map((c) => c.auth))).toEqual(new Set(['Bearer j-1']));
  });

  it('names a site the sign-in cannot use, and a token connection without an email', async () => {
    const { calls, request } = server(() => ({}));
    const other = { ...config, site: 'wiki.atlassian.net' };
    await expect(
      jira.jiraTaskSource(other, 'Bearer j-1', request).search!('x', null),
    ).rejects.toThrow('This Jira sign-in has no access to wiki.atlassian.net');
    await expect(
      jira.jiraTaskSource(config, 'api-token', request).search!('x', null),
    ).rejects.toThrow('A Jira API token needs the account email');
    expect(calls.map((c) => c.url)).toEqual([SITES]);
  });

  it('lists projects for the wizard', async () => {
    const { discover } = await import('../apps/runner/src/tracker-discover');
    const { calls, request } = server(() => ({
      values: [{ key: 'ENG', name: 'Engineering' }],
      isLast: true,
    }));
    const query = {
      op: 'discover' as const,
      kind: 'jira' as const,
      what: 'projects',
      jira: { site: config.site, email: null },
    };
    expect((await discover(query, 'Bearer j-1', request)).items).toEqual([
      { id: 'ENG', name: 'Engineering' },
    ]);
    const last = calls.at(-1)!;
    expect(last.url).toContain(`${GATEWAY}/rest/api/3/project/search`);
    expect(last.auth).toBe('Bearer j-1');
  });
});
