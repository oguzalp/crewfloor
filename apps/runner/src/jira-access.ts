import { z } from 'zod';
import { parseReply, safeJson, send } from './tracker-http.js';

/** The sites an OAuth sign-in may use; Atlassian lists every product's sites here. */
export const RESOURCES = 'https://api.atlassian.com/oauth/token/accessible-resources';
export const resourcesSchema = z.array(
  z.object({
    id: z.string().regex(/^[0-9a-f-]{36}$/i),
    url: z.url(),
    scopes: z.array(z.string()),
  }),
);
/** Host names of the Jira sites in the list. */
export const jiraSites = (resources: z.infer<typeof resourcesSchema>) =>
  resources
    .filter((x) => x.scopes.some((scope) => scope.endsWith(':jira-work')))
    .map((x) => ({ id: x.id, host: new URL(x.url).host }));

/** What an OAuth connection's secret starts with; a pasted API token never does. */
const BEARER = 'Bearer ';
export const isJiraOauth = (secret: string) => secret.startsWith(BEARER);

export async function readJiraSites(secret: string, request: typeof fetch) {
  const init = {
    redirect: 'manual' as const,
    headers: { Authorization: secret, Accept: 'application/json', 'User-Agent': 'crewfloor' },
  };
  const response = await send('Jira', request, RESOURCES, init, 'sites');
  if (!response.ok) throw new Error(`Jira answered HTTP ${response.status} for sites`);
  return jiraSites(parseReply('Jira', resourcesSchema, safeJson(await response.text()), 'sites'));
}

// A site keeps its cloud id, so it is asked for once per runner start.
const cloudIds = new Map<string, string>();

/**
 * Where a site's REST calls go and what they send: an API token goes to the site itself with the
 * account's email, an OAuth token (#9) to Atlassian's gateway under the site's cloud id.
 */
export async function jiraAccess(
  { site, email }: { site: string; email: string | null },
  secret: string,
  request: typeof fetch,
): Promise<{ base: string; authorization: string }> {
  if (!isJiraOauth(secret)) {
    if (!email) throw new Error('A Jira API token needs the account email: edit the tracker');
    const basic = Buffer.from(`${email}:${secret}`).toString('base64');
    return { base: `https://${site}`, authorization: `Basic ${basic}` };
  }
  let id = cloudIds.get(site);
  if (!id) {
    id = (await readJiraSites(secret, request)).find((x) => x.host === site)?.id;
    if (!id)
      throw new Error(`This Jira sign-in has no access to ${site}: reconnect it and pick the site`);
    cloudIds.set(site, id);
  }
  return { base: `https://api.atlassian.com/ex/jira/${id}`, authorization: secret };
}
