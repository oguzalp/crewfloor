import { z } from 'zod';
import type { SignInProvider } from '@crewfloor/shared';
import { readJiraSites } from './jira-access.js';
import { API as LINEAR_API } from './linear.js';
import { BASE as NOTION_API } from './notion.js';
import { BITBUCKET_API } from './code-host/bitbucket.js';
import { oauthBase, post, tokenReply, type OauthAdapter } from './oauth-client.js';
import { parseReply, safeJson, send } from './tracker-http.js';

const linear: OauthAdapter = {
  pkce: true,
  // `actor=app`: status changes and comments show as the app, not as the person who connected.
  authorizeParams: { scope: 'read,write', actor: 'app', prompt: 'consent' },
  async token(params, request) {
    const url = 'https://api.linear.app/oauth/token';
    return tokenReply('linear', await post('linear', url, params, 'sign-in', request));
  },
  // Personal keys go without `Bearer`, OAuth tokens with it.
  secret: (accessToken) => `Bearer ${accessToken}`,
  async account({ accessToken }, request) {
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
  post(
    'linear',
    'https://api.linear.app/oauth/revoke',
    { token, token_type_hint: hint },
    'revoke',
    request,
  );

/** Every call the Asana adapter makes; the app in Asana's developer console must allow them too. */
const ASANA_SCOPES = [
  'tasks:read',
  'tasks:write',
  'stories:read',
  'stories:write',
  'projects:read',
  'tags:read',
  'tags:write',
  'workspaces:read',
  'workspaces.typeahead:read',
  'users:read',
].join(' ');
const asana: OauthAdapter = {
  pkce: true,
  authorizeParams: { scope: ASANA_SCOPES },
  async token(params, request) {
    const url = 'https://app.asana.com/-/oauth_token';
    const json = await post('asana', url, params, 'sign-in', request);
    const who = z.object({ data: z.object({ name: z.string() }) }).safeParse(json).data;
    // The reply names no scopes: Asana grants what was asked for or refuses the sign-in.
    return { ...tokenReply('asana', json, who?.data.name), scopes: ASANA_SCOPES };
  },
  secret: (accessToken) => accessToken,
  account: async (reply) => reply.account,
  async revoke({ refreshToken }, request) {
    // Asana takes only the refresh token and ends its access tokens with it.
    if (!refreshToken) return;
    const url = 'https://app.asana.com/-/oauth_revoke';
    await post('asana', url, { token: refreshToken }, 'revoke', request);
  },
};

// The OAuth endpoints exist only in newer API versions than the one the tracker adapter pins.
const NOTION_BASIC = { json: true, basic: true, headers: { 'Notion-Version': '2026-03-11' } };
const notion: OauthAdapter = {
  pkce: false,
  authorizeParams: { owner: 'user' },
  async token(params, request) {
    const url = `${NOTION_API}/oauth/token`;
    const json = await post('notion', url, params, 'sign-in', request, NOTION_BASIC);
    const who = z.object({ workspace_name: z.string().nullish() }).safeParse(json).data;
    return tokenReply('notion', json, who?.workspace_name);
  },
  secret: (accessToken) => accessToken,
  account: async (reply) => reply.account,
  async revoke({ accessToken }, request) {
    const url = `${NOTION_API}/oauth/revoke`;
    await post('notion', url, { token: accessToken }, 'revoke', request, NOTION_BASIC);
  },
};

const jira: OauthAdapter = {
  pkce: false,
  authorizeParams: {
    audience: 'api.atlassian.com',
    scope: 'read:jira-work write:jira-work read:jira-user offline_access',
    prompt: 'consent',
  },
  async token(params, request) {
    const url = 'https://auth.atlassian.com/oauth/token';
    return tokenReply('jira', await post('jira', url, params, 'sign-in', request, { json: true }));
  },
  // `Bearer` tells the adapter to use Atlassian's gateway instead of the site (jira-access.ts).
  secret: (accessToken) => `Bearer ${accessToken}`,
  async account({ accessToken }, request) {
    const sites = await readJiraSites(`Bearer ${accessToken}`, request);
    if (!sites.length) throw new Error('This Jira sign-in gives access to no Jira site');
    return sites
      .map((x) => x.host)
      .join(', ')
      .slice(0, 300);
  },
  // Atlassian documents no revoke endpoint: people end access under their account's connected apps.
  revoke: async () => undefined,
};

/** One GET that names the account; the token goes only to `url`'s host. */
async function whoAmI<S extends z.ZodTypeAny>(
  label: string,
  url: string,
  token: string,
  schema: S,
  request: typeof fetch,
) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'User-Agent': 'crewfloor',
  };
  const response = await send(label, request, url, { redirect: 'manual', headers }, 'account');
  if (!response.ok) throw new Error(`${label} answered HTTP ${response.status} for account`);
  return parseReply(label, schema, safeJson(await response.text()), 'account');
}

const gitlab: OauthAdapter = {
  pkce: true,
  // `api` merges and opens merge requests, `write_repository` lets Git push.
  authorizeParams: { scope: 'api write_repository' },
  async token(params, request) {
    const url = `${oauthBase('gitlab')}/oauth/token`;
    return tokenReply('gitlab', await post('gitlab', url, params, 'sign-in', request));
  },
  // `Bearer` tells the code host adapter that this is no access token (code-host/gitlab.ts).
  secret: (accessToken) => `Bearer ${accessToken}`,
  async account({ accessToken }, request) {
    const schema = z.object({ username: z.string() });
    const url = `${oauthBase('gitlab')}/api/v4/user`;
    return `@${(await whoAmI('GitLab', url, accessToken, schema, request)).username}`.slice(0, 300);
  },
  async revoke({ accessToken }, request) {
    // GitLab ends the refresh token with it.
    const url = `${oauthBase('gitlab')}/oauth/revoke`;
    await post('gitlab', url, { token: accessToken }, 'revoke', request);
  },
};

const bitbucket: OauthAdapter = {
  pkce: false,
  // Bitbucket takes the permissions ticked on the OAuth consumer, not a scope parameter.
  authorizeParams: {},
  async token(params, request) {
    const url = 'https://bitbucket.org/site/oauth2/access_token';
    const json = await post('bitbucket', url, params, 'sign-in', request, { basic: true });
    return tokenReply('bitbucket', json);
  },
  secret: (accessToken) => accessToken,
  async account({ accessToken }, request) {
    const schema = z.object({ display_name: z.string() });
    const url = `${BITBUCKET_API}/user`;
    const me = await whoAmI('Bitbucket', url, accessToken, schema, request);
    return me.display_name.slice(0, 300);
  },
  // Bitbucket documents no revoke endpoint; the USER_GUIDE says where people end the access.
  revoke: async () => undefined,
};

/** RFC 7009 for providers that need no client to end a token. */
async function revokeToken(label: string, url: string, token: string, request: typeof fetch) {
  const init = {
    method: 'POST',
    redirect: 'manual' as const,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }).toString(),
  };
  const response = await send(label, request, url, init, 'revoke');
  if (!response.ok) throw new Error(`${label} revoke failed: HTTP ${response.status}`);
}

/** The email in Google's ID token. It came straight from Google over TLS, so it needs no check. */
function googleEmail(json: unknown) {
  const { id_token: token } = z.object({ id_token: z.string().optional() }).parse(json);
  const claims = safeJson(Buffer.from(token?.split('.')[1] ?? '', 'base64url').toString());
  return z.object({ email: z.string() }).safeParse(claims).data?.email ?? null;
}
// #174: Gmail, Drive and Calendar over MCP. The scopes come from the app (packages/shared/mcp-apps).
const google: OauthAdapter = {
  pkce: true,
  // Google gives a refresh token only for offline access, and again only after a new consent.
  authorizeParams: { access_type: 'offline', prompt: 'consent' },
  async token(params, request, client) {
    const url = 'https://oauth2.googleapis.com/token';
    const json = await post('google', url, params, 'sign-in', request, { client });
    return tokenReply('google', json, googleEmail(json));
  },
  secret: (accessToken) => accessToken,
  account: async ({ account }) => account,
  async revoke({ accessToken, refreshToken }, request) {
    await revokeToken(
      'Google',
      'https://oauth2.googleapis.com/revoke',
      refreshToken ?? accessToken,
      request,
    );
  },
};

const salesforceReply = z.object({ instance_url: z.url().optional() });
/** Seconds until the token ends. The reply does not say, but the token is a JWT that does. */
function salesforceExpiry(accessToken: string) {
  const claims = safeJson(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString());
  const exp = z.object({ exp: z.number() }).safeParse(claims).data?.exp;
  // An org's session timeout can be shorter: the relay also refreshes when a token is refused.
  return exp ? Math.max(0, exp - Math.floor(Date.now() / 1000)) : 30 * 60;
}
// #174: Salesforce Hosted MCP Servers, signed in to with an agent of the Headless Toolkit App.
const salesforce: OauthAdapter = {
  pkce: true,
  authorizeParams: { prompt: 'select_account' },
  async token(params, request, client, baseUrl) {
    const url = `${baseUrl}/services/oauth2/token`;
    const json = await post('salesforce', url, params, 'sign-in', request, { client });
    const instance = salesforceReply.safeParse(json).data?.instance_url;
    const reply = tokenReply('salesforce', json, instance ? new URL(instance).hostname : null);
    return { ...reply, expiresIn: reply.expiresIn ?? salesforceExpiry(reply.accessToken) };
  },
  secret: (accessToken) => accessToken,
  // The org's address: the MCP scope does not cover asking who the user is.
  account: async ({ account }) => account,
  async revoke({ accessToken, refreshToken, baseUrl }, request) {
    const url = `${baseUrl}/services/oauth2/revoke`;
    await revokeToken('Salesforce', url, refreshToken ?? accessToken, request);
  },
};

/** Slack answers 200 to a refused call too and names the reason in `error`. */
function slackReply(json: unknown, what: string) {
  const reply = z
    .object({
      ok: z.boolean(),
      error: z
        .string()
        .regex(/^[a-z_]{1,60}$/)
        .optional()
        .catch(undefined),
    })
    .safeParse(json);
  if (!reply.success || !reply.data.ok)
    throw new Error(`Slack ${what} failed: ${reply.data?.error ?? 'unexpected answer'}`);
  return json;
}
// #174: Slack's MCP server acts as the person who signs in, through your own Slack app.
const slack: OauthAdapter = {
  // Slack takes PKCE only from apps that opted in, for good; the client secret protects the code.
  pkce: false,
  authorizeParams: {},
  async token(params, request, client) {
    const url = 'https://slack.com/api/oauth.v2.user.access';
    const json = slackReply(
      await post('slack', url, params, 'sign-in', request, { client }),
      'sign-in',
    );
    const team = z.object({ team: z.object({ name: z.string() }) }).safeParse(json).data?.team;
    const reply = tokenReply('slack', json, team?.name);
    return { ...reply, scopes: reply.scopes?.replaceAll(',', ' ') ?? null };
  },
  secret: (accessToken) => accessToken,
  account: async ({ account }) => account,
  async revoke({ accessToken }, request) {
    const init = {
      method: 'POST',
      redirect: 'manual' as const,
      headers: { Authorization: `Bearer ${accessToken}` },
    };
    const response = await send(
      'Slack',
      request,
      'https://slack.com/api/auth.revoke',
      init,
      'revoke',
    );
    slackReply(safeJson(await response.text()), 'revoke');
  },
};

export const providers: Record<SignInProvider, OauthAdapter> = {
  linear,
  asana,
  notion,
  jira,
  gitlab,
  bitbucket,
  google,
  salesforce,
  slack,
};
