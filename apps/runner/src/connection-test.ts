import { z } from 'zod';
import {
  gitlabBase,
  redact,
  type ConnectionTestCommand,
  type ConnectionTestResult,
} from '@crewfloor/shared';
import { openrouterBase } from './config.js';
import { connectionSecret } from './oauth.js';
import { API as GITHUB_API } from './github.js';
import { appJwt } from './github-app.js';
import { BITBUCKET_API } from './code-host/bitbucket.js';
import { gitlabAuth } from './code-host/gitlab.js';
import { isJiraOauth, jiraSites, RESOURCES, resourcesSchema } from './jira-access.js';
import { API as LINEAR_API } from './linear.js';
import { BASE as ASANA_BASE } from './asana.js';
import { BASE as NOTION_BASE, VERSION as NOTION_VERSION } from './notion.js';
import { parseReply, safeJson, send } from './tracker-http.js';

type Probe = {
  provider: string;
  url: string;
  init: RequestInit;
  // The account label from the reply; `null` when the provider names no account.
  label: (json: unknown, headers: Headers) => string | null;
};

const UA = { 'User-Agent': 'crewfloor', Accept: 'application/json' };
const named = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');

/** One "who am I" request per connection kind, built with the adapters' hosts and headers. */
function probe(command: ConnectionTestCommand, key: string): Probe {
  const bearer = { ...UA, Authorization: `Bearer ${key}` };
  switch (command.kind) {
    case 'github_token':
      return {
        provider: 'GitHub',
        url: `${GITHUB_API}/user`,
        init: {
          headers: {
            ...bearer,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
          },
        },
        label: (json, headers) => {
          const { login } = parseReply('GitHub', z.object({ login: z.string() }), json, 'user');
          // Fine-grained tokens send no scopes header; then no scopes are shown.
          const scopes = headers.get('x-oauth-scopes')?.trim();
          return named(login, scopes && `scopes: ${scopes}`);
        },
      };
    case 'github_app':
      // #8: the App's own JWT, signed here with the private key; the reply names the App.
      return {
        provider: 'GitHub',
        url: `${GITHUB_API}/app`,
        init: {
          headers: {
            ...UA,
            Authorization: `Bearer ${appJwt(command.appId ?? '', key.replace(/\\n/g, '\n'))}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
          },
        },
        label: (json) => {
          const app = z.object({
            slug: z.string(),
            owner: z.object({ login: z.string() }).nullish(),
          });
          const { slug, owner } = parseReply('GitHub', app, json, 'app');
          return named(`${slug}[bot]`, owner?.login);
        },
      };
    case 'gitlab_token': {
      // #75: gitlab.com or the connection's self-managed URL; project tokens answer as their bot user.
      const base = gitlabBase(command.baseUrl);
      if (!base) throw new Error('Use an https GitLab URL such as https://gitlab.example.com');
      return {
        provider: 'GitLab',
        url: `${base}/api/v4/user`,
        init: { headers: { ...UA, ...gitlabAuth(key) } },
        label: (json) => {
          const me = z.object({ username: z.string(), name: z.string().optional() });
          const { username, name } = parseReply('GitLab', me, json, 'user');
          return named(`@${username}`, name);
        },
      };
    }
    case 'bitbucket_token':
      // #76: API tokens and access tokens both take Bearer; an access token has no user, so a
      // repository list proves the key instead.
      return {
        provider: 'Bitbucket',
        url: `${BITBUCKET_API}/repositories?role=member&pagelen=1`,
        init: { headers: bearer },
        label: (json) => {
          const page = z.object({ values: z.array(z.object({ full_name: z.string() })) });
          const [first] = parseReply('Bitbucket', page, json, 'repositories').values;
          return first ? `sees ${first.full_name.split('/')[0]}` : null;
        },
      };
    case 'linear_key':
      return {
        provider: 'Linear',
        url: LINEAR_API,
        init: {
          method: 'POST',
          // Personal API keys go without `Bearer`.
          headers: { ...UA, Authorization: key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'query Viewer { viewer { name email } }' }),
        },
        label: (json) => {
          const viewer = z.object({ name: z.string(), email: z.string().optional() });
          const reply = z.object({ data: z.object({ viewer }) });
          const { name, email } = parseReply('Linear', reply, json, 'viewer').data.viewer;
          return named(name, email);
        },
      };
    case 'jira_token': {
      // #9: an OAuth sign-in names its sites itself, so it needs no task source.
      if (isJiraOauth(key))
        return {
          provider: 'Jira',
          url: RESOURCES,
          init: { headers: { ...UA, Authorization: key } },
          label: (json) =>
            named(
              ...jiraSites(parseReply('Jira', resourcesSchema, json, 'sites')).map((x) => x.host),
            ) || null,
        };
      if (!command.jira?.email)
        throw new Error('Add a Jira task source first: Jira needs its site and email');
      const auth = Buffer.from(`${command.jira.email}:${key}`).toString('base64');
      return {
        provider: 'Jira',
        url: `https://${command.jira.site}/rest/api/3/myself`,
        init: { headers: { ...UA, Authorization: `Basic ${auth}` } },
        label: (json) => {
          const me = z.object({ displayName: z.string(), emailAddress: z.string().optional() });
          const { displayName, emailAddress } = parseReply('Jira', me, json, 'account');
          return named(displayName, emailAddress);
        },
      };
    }
    case 'asana_token':
      return {
        provider: 'Asana',
        url: `${ASANA_BASE}/users/me`,
        init: { headers: bearer },
        label: (json) => {
          const me = z.object({
            data: z.object({ name: z.string(), email: z.string().optional() }),
          });
          const { name, email } = parseReply('Asana', me, json, 'user').data;
          return named(name, email);
        },
      };
    case 'notion_token':
      return {
        provider: 'Notion',
        url: `${NOTION_BASE}/users/me`,
        init: { headers: { ...bearer, 'Notion-Version': NOTION_VERSION } },
        label: (json) => {
          const bot = z.object({ workspace_name: z.string().nullish() }).passthrough();
          const me = z.object({ name: z.string().nullish(), bot: bot.optional() });
          const { name, bot: info } = parseReply('Notion', me, json, 'user');
          return named(name, info?.workspace_name) || null;
        },
      };
    case 'anthropic_key':
      // Runs ignore a base URL for Anthropic keys, so the test does too.
      return {
        provider: 'Anthropic',
        url: 'https://api.anthropic.com/v1/models?limit=1',
        init: { headers: { ...UA, 'x-api-key': key, 'anthropic-version': '2023-06-01' } },
        label: () => null,
      };
    case 'openrouter_key': {
      // `/key`, not `/models`: the models list is public and accepts any key.
      const base = openrouterBase(command.baseUrl);
      return {
        provider: 'OpenRouter',
        url: `${base}/v1/key`,
        init: { headers: bearer },
        label: (json) => {
          parseReply('OpenRouter', z.object({ data: z.object({}).passthrough() }), json, 'key');
          return null;
        },
      };
    }
    default:
      throw new Error('Local sign-in connections have no key to test');
  }
}

/**
 * Asks the provider who the connection's key belongs to. Always resolves: a failure is one line
 * without the key, never a provider body. Redirects are not followed, so the key goes to one host.
 */
export async function testConnection(
  command: ConnectionTestCommand,
  request: typeof fetch = fetch,
): Promise<Omit<ConnectionTestResult, 'commandId'>> {
  let key: string | undefined;
  try {
    key = await connectionSecret(command, request);
    const { provider, url, init, label } = probe(command, key);
    const response = await send(
      provider,
      request,
      url,
      { ...init, redirect: 'manual' },
      'who am I',
    );
    if (response.status === 401 || response.status === 403)
      throw new Error(`${provider} rejected the key (HTTP ${response.status})`);
    if (!response.ok) throw new Error(`${provider} answered HTTP ${response.status}`);
    const json = safeJson(await response.text());
    if (json === undefined) throw new Error(`${provider} sent invalid JSON`);
    return { accountLabel: label(json, response.headers) ?? 'Key accepted', error: null };
  } catch (e) {
    let message = e instanceof Error ? e.message : String(e);
    if (key) message = message.split(key).join('[REDACTED]');
    return { accountLabel: null, error: redact(message).split('\n')[0].slice(0, 500) };
  }
}
