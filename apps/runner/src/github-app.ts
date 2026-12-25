import { createSign } from 'node:crypto';
import { z } from 'zod';
import type { CredentialCarrier } from '@crewfloor/shared';
import { resolveSecret } from './config.js';
import { API } from './github.js';
import { parseReply, safeJson, send } from './tracker-http.js';

/** #8: what a caller may do with an installation token; GitHub grants no more than asked. */
export type AppPermissions = Partial<
  Record<
    'contents' | 'pull_requests' | 'issues' | 'actions' | 'checks' | 'metadata' | 'statuses',
    'read' | 'write'
  >
>;

export const MERGE_PERMISSIONS: AppPermissions = {
  contents: 'write',
  pull_requests: 'write',
  checks: 'read',
  statuses: 'read',
  metadata: 'read',
};
/** #178: read apart from the merge, so an App without it still merges and only misses the logs. */
export const LOGS_PERMISSIONS: AppPermissions = { actions: 'read', metadata: 'read' };
export const ISSUES_PERMISSIONS: AppPermissions = { issues: 'write', metadata: 'read' };

const b64url = (x: string | Buffer) => Buffer.from(x).toString('base64url');

/**
 * The App's own JWT (RS256, 9 minutes, issued 60 s back for clock drift), signed with the private
 * key that never leaves this host.
 */
export function appJwt(appId: string, privateKey: string, now = Date.now()) {
  const iat = Math.floor(now / 1000) - 60;
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iat, exp: iat + 600, iss: appId }));
  const signature = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey);
  return `${head}.${body}.${b64url(signature)}`;
}

const installationSchema = z.object({ id: z.number() }).passthrough();
const tokenSchema = z.object({ token: z.string(), expires_at: z.string() }).passthrough();
const installationsSchema = z.array(installationSchema);
const reposSchema = z.object({
  repositories: z.array(z.object({ full_name: z.string() }).passthrough()),
});

type Cached = { token: string; expires: number };
const cache = new Map<string, Cached>();
const MARGIN_MS = 5 * 60 * 1000;

export async function call(
  request: typeof fetch,
  method: string,
  path: string,
  auth: string,
  body?: unknown,
) {
  const response = await send(
    'GitHub',
    request,
    `${API}${path}`,
    {
      method,
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${auth}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'crewfloor',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    `${method} ${path}`,
  );
  const json = safeJson(await response.text().catch(() => ''));
  if (response.status === 404 && path.endsWith('/installation'))
    throw new Error(`The GitHub App is not installed on ${path.split('/').slice(2, 4).join('/')}`);
  if (!response.ok) {
    const message = z.object({ message: z.string() }).safeParse(json).data?.message ?? '';
    throw new Error(`GitHub ${response.status} for ${method} ${path}: ${message.slice(0, 200)}`);
  }
  return json;
}

export const appKey = (carrier: CredentialCarrier) => {
  if (!carrier.appId) throw new Error(`Connection "${carrier.name}" has no GitHub App ID`);
  return {
    appId: carrier.appId,
    jwt: appJwt(carrier.appId, resolveSecret(carrier).replace(/\\n/g, '\n')),
  };
};

/** #8b: mints a token for one repository with only `permissions`, valid 1 h, never cached. */
export async function mintInstallationToken(
  carrier: CredentialCarrier,
  repo: string,
  permissions: AppPermissions,
  request: typeof fetch = fetch,
) {
  const { jwt } = appKey(carrier);
  const [owner, name] = repo.split('/');
  const installation = parseReply(
    'GitHub',
    installationSchema,
    await call(request, 'GET', `/repos/${owner}/${name}/installation`, jwt),
    'installation',
  );
  const minted = parseReply(
    'GitHub',
    tokenSchema,
    await call(request, 'POST', `/app/installations/${installation.id}/access_tokens`, jwt, {
      repositories: [name],
      permissions,
    }),
    'installation token',
  );
  return { token: minted.token, expires: Date.parse(minted.expires_at) };
}

/**
 * #8: a token for one repository of the App's installation, with only `permissions`, valid 1 h.
 * Reused from memory until 5 minutes before it expires.
 */
export async function installationToken(
  carrier: CredentialCarrier,
  repo: string,
  permissions: AppPermissions,
  request: typeof fetch = fetch,
  now = Date.now(),
) {
  const key = `${appKey(carrier).appId}:${repo.toLowerCase()}:${JSON.stringify(permissions)}`;
  const hit = cache.get(key);
  if (hit && hit.expires - MARGIN_MS > now) return hit.token;
  const minted = await mintInstallationToken(carrier, repo, permissions, request);
  cache.set(key, minted);
  return minted.token;
}

/** Ends an installation token at once (GitHub: 204); a token already gone counts as revoked. */
export async function revokeInstallationToken(token: string, request: typeof fetch = fetch) {
  for (const [key, value] of cache) if (value.token === token) cache.delete(key);
  try {
    await call(request, 'DELETE', '/installation/token', token);
  } catch (e) {
    if (!(e instanceof Error && / 401 /.test(e.message))) throw e;
  }
}

/** The repositories every installation of the App can reach (the tracker wizard's repo list). */
export async function appRepositories(carrier: CredentialCarrier, request: typeof fetch = fetch) {
  const { jwt } = appKey(carrier);
  const installations = parseReply(
    'GitHub',
    installationsSchema,
    await call(request, 'GET', '/app/installations?per_page=100', jwt),
    'installations',
  );
  const names: string[] = [];
  for (const { id } of installations) {
    const minted = parseReply(
      'GitHub',
      tokenSchema,
      await call(request, 'POST', `/app/installations/${id}/access_tokens`, jwt, {
        permissions: { metadata: 'read' },
      }),
      'installation token',
    );
    // shortcut: first 100 repositories per installation.
    const page = await call(
      request,
      'GET',
      '/installation/repositories?per_page=100',
      minted.token,
    );
    names.push(
      ...parseReply('GitHub', reposSchema, page, 'repositories').repositories.map(
        (r) => r.full_name,
      ),
    );
    await revokeInstallationToken(minted.token, request);
  }
  return names;
}

/**
 * #8: the token a GitHub call for `repo` uses: a fresh installation token for a GitHub App
 * connection, the connection's own token (PAT) otherwise.
 */
export async function githubToken(
  carrier: CredentialCarrier | null | undefined,
  repo: string,
  permissions: AppPermissions,
  request: typeof fetch = fetch,
) {
  if (!carrier) return undefined;
  if (carrier.kind === 'github_app') return installationToken(carrier, repo, permissions, request);
  return resolveSecret(carrier);
}

/** Tests only: forget cached tokens. */
export const clearTokenCache = () => cache.clear();
