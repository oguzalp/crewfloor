import { z } from 'zod';
import type { OauthProvider } from '@crewfloor/shared';
import { readJiraSites } from './jira-access.js';
import { API as LINEAR_API } from './linear.js';
import { BASE as NOTION_API } from './notion.js';
import { post, tokenReply, type OauthAdapter } from './oauth-client.js';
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
const NOTION_BASIC = { basic: true, headers: { 'Notion-Version': '2026-03-11' } };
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
    return tokenReply('jira', await post('jira', url, params, 'sign-in', request, {}));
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

export const providers: Record<OauthProvider, OauthAdapter> = { linear, asana, notion, jira };
