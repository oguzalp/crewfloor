import { z } from 'zod';
import {
  gitlabBase,
  oauthClientVars,
  oauthProviderSchema,
  signInLabel,
  type SignInProvider,
} from '@crewfloor/shared';
import { parseReply, safeJson, send } from './tracker-http.js';

export type TokenReply = {
  accessToken: string;
  refreshToken: string | null;
  /** Seconds; null = no expiry given. */
  expiresIn: number | null;
  scopes: string | null;
  /** Whose sign-in it is, when the token reply says so. */
  account: string | null;
};
/** `secret`: null for a Salesforce agent registered without one. */
export type OauthClient = { id: string; secret: string | null };
export type OauthAdapter = {
  /** False = the provider documents no PKCE; the client secret and `state` protect the code. */
  pkce: boolean;
  /** Scopes and provider extras of the authorize URL. */
  authorizeParams: Record<string, string>;
  /** `client`: an MCP app's own OAuth client (#174); the others have theirs in `.env`. */
  token: (
    params: Record<string, string>,
    request: typeof fetch,
    client?: OauthClient,
    baseUrl?: string | null,
  ) => Promise<TokenReply>;
  /** What the tracker adapter puts where a pasted key goes. */
  secret: (accessToken: string) => string;
  account: (reply: TokenReply, request: typeof fetch) => Promise<string | null>;
  revoke: (
    tokens: { accessToken: string; refreshToken: string | null; baseUrl?: string | null },
    request: typeof fetch,
  ) => Promise<void>;
};

/** Your own OAuth app, from the runner's `.env`; null = not set up on this host. */
export function clientOf(provider: SignInProvider): OauthClient | null {
  const own = oauthProviderSchema.safeParse(provider);
  if (!own.success) return null;
  const vars = oauthClientVars(own.data);
  const id = process.env[vars.id];
  const secret = process.env[vars.secret];
  return id && secret ? { id, secret } : null;
}

/** #77: the GitLab instance your OAuth app is on (`GITLAB_OAUTH_BASE_URL`); null for the others. */
export function oauthBase(provider: SignInProvider) {
  if (provider !== 'gitlab') return null;
  const base = gitlabBase(process.env.GITLAB_OAUTH_BASE_URL);
  if (!base)
    throw new Error(
      'GITLAB_OAUTH_BASE_URL must be an https URL such as https://gitlab.example.com',
    );
  return base;
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().nullish(),
  expires_in: z.number().nullish(),
  scope: z.union([z.string(), z.array(z.string())]).nullish(),
});

/**
 * One post to a token or revoke endpoint: a form, or JSON with `json`. The client goes in the body,
 * or with `basic` in the Authorization header. Errors never hold a token or the client secret.
 */
export async function post(
  provider: SignInProvider,
  url: string,
  params: Record<string, string>,
  what: string,
  request: typeof fetch,
  how: {
    json?: boolean;
    basic?: boolean;
    headers?: Record<string, string>;
    client?: OauthClient;
  } = {},
) {
  const label = signInLabel(provider);
  const client = how.client ?? clientOf(provider);
  if (!client) throw new Error(`No ${label} OAuth app on this host`);
  const auth = Buffer.from(`${client.id}:${client.secret}`).toString('base64');
  const body = how.basic
    ? params
    : { ...params, client_id: client.id, ...(client.secret && { client_secret: client.secret }) };
  const init = {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'crewfloor',
      ...how.headers,
      ...(how.basic && { Authorization: `Basic ${auth}` }),
      'Content-Type': how.json ? 'application/json' : 'application/x-www-form-urlencoded',
    },
    body: how.json ? JSON.stringify(body) : new URLSearchParams(body).toString(),
  };
  const response = await send(
    label,
    request,
    url,
    { method: 'POST', redirect: 'manual', ...init },
    what,
  );
  const reply = safeJson(await response.text().catch(() => ''));
  if (response.ok) return reply;
  // Only the standard error code is shown (RFC 6749 §5.2; Notion names it `code`), never the text.
  const errorCode = z.string().regex(/^[a-z_]{1,60}$/);
  const code =
    z.object({ error: errorCode }).safeParse(reply).data?.error ??
    z.object({ code: errorCode }).safeParse(reply).data?.code;
  if (code === 'invalid_grant')
    throw new Error(`${label} no longer accepts this sign-in: reconnect it in Settings`);
  throw new Error(`${label} ${what} failed: HTTP ${response.status}${code ? ` ${code}` : ''}`);
}

/** The fields every provider's token reply shares. */
export function tokenReply(
  provider: SignInProvider,
  json: unknown,
  account: string | null = null,
): TokenReply {
  const reply = parseReply(signInLabel(provider), tokenSchema, json, 'token');
  return {
    accessToken: reply.access_token,
    refreshToken: reply.refresh_token ?? null,
    expiresIn: reply.expires_in ?? null,
    scopes: Array.isArray(reply.scope) ? reply.scope.join(' ') : (reply.scope ?? null),
    account: account?.slice(0, 300) || null,
  };
}
