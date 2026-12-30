import {
  MCP_APPS,
  mcpAppProvider,
  SALESFORCE_SERVERS,
  type McpAppId,
  type McpAppOptions,
  type McpServerInput,
} from '@crewfloor/shared';

type Grant = { name: string; tools: string[] | null };
/** A row of `GET /state` → `mcpServers`. */
export type McpServerRow = Omit<McpServerInput, 'command' | 'url'> & {
  id: string;
  command: string | null;
  url: string | null;
  source: string;
  // #174: an app from the list. `clientKeyId` and `keyId` name the runner key its values are sealed
  // to; null = none stored.
  app: McpAppId | null;
  clientKeyId: string | null;
  keyId: string | null;
  accountLabel: string | null;
  allowChanges: boolean;
  // Salesforce only; empty for the others.
  appOptions: Partial<McpAppOptions>;
  health: 'unknown' | 'ok' | 'error';
  tools: string[] | null;
  checkedAt: string | null;
  lastError: string | null;
  access: {
    agents: (Grant & { agentId: string })[];
    departments: (Grant & { departmentId: string })[];
  };
};
export type RefRow = [name: string, ref: string];
export type McpForm = {
  name: string;
  transport: 'stdio' | 'http';
  command: string;
  args: string;
  url: string;
  envRefs: RefRow[];
  headerRefs: RefRow[];
  bearerTokenRef: string;
};

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * Whether an app can be used: `connect` = not signed in yet, `rekey` = the runner has another key
 * now, so what was sealed to the old one is lost.
 */
export function appState(s: Pick<McpServerRow, 'app' | 'keyId'>, runnerKeyId: string | undefined) {
  if (!s.app) return 'ready';
  if (!s.keyId) return 'connect';
  return runnerKeyId && s.keyId !== runnerKeyId ? 'rekey' : 'ready';
}

/** `Gmail · me@example.com · read only`. */
export function appSummary(
  s: Pick<McpServerRow, 'app' | 'keyId' | 'accountLabel' | 'allowChanges' | 'appOptions'>,
) {
  const app = s.app!;
  const { server } = s.appOptions;
  const access = !mcpAppProvider(app)
    ? 'signed in with a token'
    : server
      ? // A chosen server decides itself what it allows.
        (SALESFORCE_SERVERS.find((x) => x.name === server)?.label ?? server)
      : s.keyId && (s.allowChanges ? 'can make changes' : 'read only');
  const org = s.appOptions.environment === 'sandbox' && 'sandbox';
  return [MCP_APPS[app].label, org, s.accountLabel, access].filter(Boolean).join(' · ');
}

/** `stdio · npx` or `HTTP · api.example.com`, plus which auth refs are set. */
export function transportSummary(
  s: Pick<McpServerRow, 'transport' | 'url' | 'command' | 'bearerTokenRef' | 'headerRefs'>,
) {
  const parts =
    s.transport === 'http' ? ['HTTP', s.url && host(s.url)] : ['stdio', s.command ?? undefined];
  if (s.bearerTokenRef) parts.push('token ref');
  if (Object.keys(s.headerRefs).length) parts.push('headers');
  return parts.filter(Boolean).join(' · ');
}

/** Departments first, then agents, as DESIGN "Apps (MCP)" lists them. */
export function accessSummary(access: McpServerRow['access']) {
  const names = [...access.departments, ...access.agents].map((x) => x.name);
  return names.length ? names.join(', ') : 'No access yet';
}

/** A grant name from F0 turned into a registry row by the migration, with nothing to run. */
export const needsSetup = (s: McpServerRow) => s.source === 'migrated' && !s.command && !s.url;

export const healthLabel = { unknown: 'Not checked', ok: 'Healthy', error: 'Check failed' };
export const healthDot = { unknown: 'bg-faint', ok: 'bg-status-done', error: 'bg-status-stopped' };

/** The office strip: only servers that are on, because runs leave the others out. */
export const officeServers = (servers: Pick<McpServerRow, 'name' | 'enabled' | 'health'>[]) =>
  servers.filter((s) => s.enabled).map(({ name, health }) => ({ name, health }));
export type OfficeServer = ReturnType<typeof officeServers>[number];

/** Host variables the runner's last heartbeat reported as unset; unknown refs are not listed. */
export function missingRefs(s: McpServerRow, onHost: Record<string, boolean> | undefined) {
  const refs = [...Object.values(s.envRefs), ...Object.values(s.headerRefs), s.bearerTokenRef];
  return [...new Set(refs)].filter((ref): ref is string => !!ref && onHost?.[ref] === false);
}

/** Adds or removes one tool in the comma-separated list of the Access dialog. */
export function toggleTool(text: string, tool: string) {
  const tools = parseTools(text) ?? [];
  return formatTools(tools.includes(tool) ? tools.filter((x) => x !== tool) : [...tools, tool]);
}

/** Empty means all tools (`null`); otherwise a comma-separated, de-duplicated list. */
export function parseTools(text: string) {
  const tools = [
    ...new Set(
      text
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
  return tools.length ? tools : null;
}
export const formatTools = (tools: string[] | null) => tools?.join(', ') ?? '';

export function serverToForm(s: McpServerRow | null): McpForm {
  return {
    name: s?.name ?? '',
    transport: s?.transport ?? 'stdio',
    command: s?.command ?? '',
    args: s?.args.join('\n') ?? '',
    url: s?.url ?? '',
    envRefs: Object.entries(s?.envRefs ?? {}),
    headerRefs: Object.entries(s?.headerRefs ?? {}),
    bearerTokenRef: s?.bearerTokenRef ?? '',
  };
}

const refs = (rows: RefRow[]) =>
  Object.fromEntries(rows.map(([k, v]) => [k.trim(), v.trim()]).filter(([k, v]) => k || v));

/** The POST/PATCH body; fields of the other transport are cleared so they never linger. */
export function formToBody(f: McpForm) {
  const stdio = f.transport === 'stdio';
  return {
    name: f.name.trim(),
    transport: f.transport,
    command: stdio ? f.command.trim() || null : null,
    // One argument per line, so arguments with spaces survive.
    args: stdio ? f.args.split('\n').filter((x) => x.trim()) : [],
    url: stdio ? null : f.url.trim() || null,
    envRefs: stdio ? refs(f.envRefs) : {},
    headerRefs: stdio ? {} : refs(f.headerRefs),
    bearerTokenRef: stdio ? null : f.bearerTokenRef.trim() || null,
  };
}
