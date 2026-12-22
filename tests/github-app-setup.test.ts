import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import {
  githubAppConvertResultSchema,
  githubAppFormAction,
  githubAppManifest,
  githubAppSetupRequestSchema,
} from '../packages/shared/src/index';

describe('#8c manifest', () => {
  it('asks for the permissions Crewfloor uses, back to the callback', () => {
    const manifest = githubAppManifest(
      githubAppSetupRequestSchema.parse({ name: 'my-crewfloor' }),
      'https://crewfloor.example.com/',
    );
    expect(manifest).toMatchObject({
      name: 'my-crewfloor',
      url: 'https://crewfloor.example.com',
      redirect_url: 'https://crewfloor.example.com/api/v1/github-app/callback',
      public: false,
      default_permissions: {
        contents: 'write',
        pull_requests: 'write',
        issues: 'write',
        checks: 'read',
        statuses: 'read',
        metadata: 'read',
      },
    });
  });

  it('names no webhook, which GitHub refuses on a local address even when inactive', () => {
    const request = githubAppSetupRequestSchema.parse({ name: 'my-crewfloor' });
    expect(githubAppManifest(request, 'http://127.0.0.1:4311')).not.toHaveProperty(
      'hook_attributes',
    );
  });

  it('posts to the user or organization page with the state', () => {
    expect(githubAppFormAction(null, 'a+b')).toBe(
      'https://github.com/settings/apps/new?state=a%2Bb',
    );
    expect(githubAppFormAction('acme', 's')).toBe(
      'https://github.com/organizations/acme/settings/apps/new?state=s',
    );
  });

  it('refuses a bad organization, a long name and a non-GitHub App page', () => {
    expect(githubAppSetupRequestSchema.safeParse({ name: 'x', org: '../evil' }).success).toBe(
      false,
    );
    expect(githubAppSetupRequestSchema.safeParse({ name: 'x'.repeat(35) }).success).toBe(false);
    expect(
      githubAppConvertResultSchema.safeParse({
        appId: '1',
        slug: 's',
        htmlUrl: 'https://evil.example/apps/s',
        sealed: 'AQ',
        keyId: '0123456789abcdef',
      }).success,
    ).toBe(false);
  });
});

describe('#8c runner conversion', () => {
  let convertManifest: typeof import('../apps/runner/src/github-app-setup').convertManifest;
  let openSecret: typeof import('../apps/runner/src/runner-key').openSecret;
  let runnerKey: typeof import('../apps/runner/src/runner-key').runnerKey;
  beforeAll(async () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    process.env.CREWFLOOR_RUNNER_KEY = JSON.stringify(privateKey.export({ format: 'jwk' }));
    ({ convertManifest } = await import('../apps/runner/src/github-app-setup'));
    ({ openSecret, runnerKey } = await import('../apps/runner/src/runner-key'));
  });
  afterAll(() => {
    delete process.env.CREWFLOOR_RUNNER_KEY;
  });

  const PEM = '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\n';
  const reply = (status: number, body: unknown) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const request = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { calls, request };
  };

  it('seals the private key to the runner key and keeps no other secret', async () => {
    const { calls, request } = reply(201, {
      id: 123,
      slug: 'my-crewfloor',
      html_url: 'https://github.com/apps/my-crewfloor',
      pem: PEM,
      client_secret: 'cs_secret',
      webhook_secret: 'wh_secret',
    });
    const result = await convertManifest('code_1', request);
    expect(calls[0].url).toBe('https://api.github.com/app-manifests/code_1/conversions');
    expect(calls[0].init.method).toBe('POST');
    expect(new Headers(calls[0].init.headers).get('authorization')).toBeNull();
    expect(result).toMatchObject({
      appId: '123',
      slug: 'my-crewfloor',
      htmlUrl: 'https://github.com/apps/my-crewfloor',
      keyId: runnerKey().keyId,
    });
    if (!('sealed' in result)) throw new Error('no key');
    expect(openSecret(result.sealed, result.keyId, runnerKey())).toBe(PEM);
    expect(JSON.stringify(result)).not.toMatch(/cs_secret|wh_secret|PRIVATE KEY/);
    expect(githubAppConvertResultSchema.safeParse(result).success).toBe(true);
  });

  it('says the code is single-use when GitHub refuses it', async () => {
    const { request } = reply(404, { message: 'Not Found' });
    expect(await convertManifest('used', request)).toEqual({
      error: expect.stringMatching(/single-use/),
    });
  });
});
