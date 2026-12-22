import { z } from 'zod';
import { OAUTH_PROVIDERS, type OauthProvider } from '@crewfloor/shared';
import { API as LINEAR_API } from './linear.js';
import { parseReply, safeJson, send } from './tracker-http.js';

export type TokenReply = {
  accessToken: string;
  refreshToken: string | null;
  /** Seconds; null = no expiry given. */
  expiresIn: number | null;
  scopes: string | null;
};
type Adapter = {
  /** Scopes and provider extras of the authorize URL. */
  authorizeParams: Record<string, string>;
  token: (params: Record<string, string>, request: typeof fetch) => Promise<TokenReply>;
  /** What the tracker adapter puts where a pasted key goes. */
  secret: (accessToken: string) => string;
  account: (accessToken: string, request: typeof fetch) => Promise<string | null>;
  revoke: (
    tokens: { accessToken: string; refreshToken: string | null },
    request: typeof fetch,
  ) => Promise<void>;
};

/** Your own OAuth app, from the runner's `.env`; null = not set up on this host. */
export function clientOf(provider: OauthProvider) {
  const prefix = `${provider.toUpperCase()}_OAUTH_CLIENT`;
  const id = process.env[`${prefix}_ID`];
  const secret = process.env[`${prefix}_SECRET`];
  return id && secret ? { id, secret } : null;
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().nullish(),
  expires_in: z.number().nullish(),
  scope: z.union([z.string(), z.array(z.string())]).nullish(),
});

/** One form post to a token or revoke endpoint; errors never hold a token or the client secret. */
async function form(
  provider: OauthProvider,
  url: string,
  params: Record<string, string>,
  what: string,
  request: typeof fetch,
) {
  const { label } = OAUTH_PROVIDERS[provider];
  const client = clientOf(provider);
  if (!client) throw new Error(`No ${label} OAuth app on this host`);
  const response = await send(
    label,
    request,
    url,
    {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'crewfloor',
      },
      body: new URLSearchParams({
        ...params,
        client_id: client.id,
        client_secret: client.secret,
      }).toString(),
    },
    what,
  );
  const json = safeJson(await response.text().catch(() => ''));
  if (response.ok) return json;
  // Only the standard error code is shown (RFC 6749 §5.2), never the provider's text.
  const code = z.object({ error: z.string().regex(/^[a-z_]{1,60}$/) }).safeParse(json).data?.error;
  if (code === 'invalid_grant')
    throw new Error(`${label} no longer accepts this sign-in: reconnect it in Settings`);
  throw new Error(`${label} ${what} failed: HTTP ${response.status}${code ? ` ${code}` : ''}`);
}

const linear: Adapter = {
  // `actor=app`: status changes and comments show as the app, not as the person who connected.
  authorizeParams: { scope: 'read,write', actor: 'app', prompt: 'consent' },
  async token(params, request) {
    const json = await form(
      'linear',
      'https://api.linear.app/oauth/token',
      params,
      'sign-in',
      request,
    );
    const reply = parseReply('Linear', tokenSchema, json, 'token');
    return {
      accessToken: reply.access_token,
      refreshToken: reply.refresh_token ?? null,
      expiresIn: reply.expires_in ?? null,
      scopes: Array.isArray(reply.scope) ? reply.scope.join(' ') : (reply.scope ?? null),
    };
  },
  // Personal keys go without `Bearer`, OAuth tokens with it.
  secret: (accessToken) => `Bearer ${accessToken}`,
  async account(accessToken, request) {
    const response = await send(
      'Linear',
      request,
      LINEAR_API,
      {
        method: 'POST',
        redirect: 'manual',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'User-Agent': 'crewfloor',
        },
        body: JSON.stringify({ query: 'query { organization { name } }' }),
      },
      'workspace',
    );
    const reply = z.object({
      data: z.object({ organization: z.object({ name: z.string() }) }),
    });
    const json = safeJson(await response.text());
    return parseReply('Linear', reply, json, 'workspace').data.organization.name.slice(0, 300);
  },
  async revoke({ accessToken, refreshToken }, request) {
    // Both tokens; Linear answers 400 for one the other call already ended.
    const results = await Promise.allSettled([
      ...(refreshToken ? [revokeLinear(refreshToken, 'refresh_token', request)] : []),
      revokeLinear(accessToken, 'access_token', request),
    ]);
    const [first] = results;
    if (first.status === 'rejected' && results.every((x) => x.status === 'rejected'))
      throw first.reason;
  },
};
const revokeLinear = (token: string, hint: string, request: typeof fetch) =>
  form(
    'linear',
    'https://api.linear.app/oauth/revoke',
    { token, token_type_hint: hint },
    'revoke',
    request,
  );

export const providers: Record<OauthProvider, Adapter> = { linear };
