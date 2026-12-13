import { apiTokenScopes, type ApiToken, type ApiTokenScope } from '@crewfloor/shared';

export const scopeLabels: Record<ApiTokenScope, string> = {
  read: 'Read projects, agents, tasks, runs and approvals',
  'tasks:write': 'Create, update and comment on tasks; manage goals',
  'runs:write': 'Start, retry and cancel runs, workflows and batches',
  'approvals:decide': 'Allow or deny approval requests',
};
/** Ticked on a new token; `approvals:decide` stays opt-in. */
export const defaultScopes: ApiTokenScope[] = apiTokenScopes.filter(
  (s) => s !== 'approvals:decide',
);

/** Same rule as the API's tokenState(): revoked wins over expired. */
export function tokenStatus(t: Pick<ApiToken, 'expiresAt' | 'revokedAt'>, now = Date.now()) {
  if (t.revokedAt && new Date(t.revokedAt).getTime() <= now) return 'revoked';
  if (t.expiresAt && new Date(t.expiresAt).getTime() <= now) return 'expired';
  return 'active';
}

/**
 * The MCP endpoint for the app at `origin`. Locally the web app (4311) does not proxy `/mcp`, so
 * agents use the API's own port, published on localhost only; a hosted instance serves `/mcp` on
 * the app's own origin (Caddy routes it to the API).
 */
export function mcpUrlFor(origin: string) {
  const { hostname, protocol, host } = new URL(origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  return local ? 'http://localhost:4310/mcp' : `${protocol}//${host}/mcp`;
}
/** Setup that reads the token from CREWFLOOR_TOKEN, so the token never sits in a config file. */
export function setupSnippets(origin: string) {
  const url = mcpUrlFor(origin);
  return {
    claude: `claude mcp add --transport http crewfloor ${url} --header "Authorization: Bearer $CREWFLOOR_TOKEN"`,
    codex: `[mcp_servers.crewfloor]\nurl = "${url}"\nbearer_token_env_var = "CREWFLOOR_TOKEN"`,
  };
}
