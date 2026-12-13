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

// The API publishes port 4310 on localhost only (compose.yaml), so the URL is fixed.
const mcpUrl = 'http://localhost:4310/mcp';
/** Setup that reads the token from CREWFLOOR_TOKEN, so the token never sits in a config file. */
export const setupSnippets = {
  claude: `claude mcp add --transport http crewfloor ${mcpUrl} --header "Authorization: Bearer $CREWFLOOR_TOKEN"`,
  codex: `[mcp_servers.crewfloor]\nurl = "${mcpUrl}"\nbearer_token_env_var = "CREWFLOOR_TOKEN"`,
};
