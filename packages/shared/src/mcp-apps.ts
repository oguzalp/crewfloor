import { z } from 'zod';
import { keyIdSchema, sealedSecretSchema } from './sealed';

/**
 * #174: apps an agent reaches through their own hosted MCP server. The address and the scopes are
 * fixed here, on the API and the runner alike, so a stored credential only ever goes to its app.
 */
export const mcpOauthProviderSchema = z.enum(['google', 'salesforce', 'slack']);
export type McpOauthProvider = z.infer<typeof mcpOauthProviderSchema>;
export const MCP_OAUTH_PROVIDERS: Record<
  McpOauthProvider,
  {
    label: string;
    authorizeUrl: string;
    /** Asked for with every sign-in, next to the app's own scopes. */
    scopes: string[];
    /** One client and account serve all its apps, and ending one sign-in ends them all. */
    accountWide: boolean;
    /** Of the two names of this computer, takes `localhost` but not 127.0.0.1 in a callback address. */
    localhostOnly?: boolean;
  }
> = {
  google: {
    label: 'Google',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    scopes: ['openid', 'email'],
    accountWide: true,
  },
  salesforce: {
    label: 'Salesforce',
    authorizeUrl: 'https://login.salesforce.com/services/oauth2/authorize',
    scopes: ['refresh_token'],
    accountWide: false,
    localhostOnly: true,
  },
  slack: {
    label: 'Slack',
    authorizeUrl: 'https://slack.com/oauth/v2_user/authorize',
    scopes: [],
    accountWide: false,
    localhostOnly: true,
  },
};

/** The id is also the default server name, which agent templates refer to. */
export const mcpAppIdSchema = z.enum([
  'gmail',
  'google-drive',
  'google-calendar',
  'salesforce',
  'slack',
  'monday',
]);
export type McpAppId = z.infer<typeof mcpAppIdSchema>;
type McpAppAuth =
  // `read` is what a sign-in asks for; `change` replaces it when changes are allowed.
  | { type: 'oauth'; provider: McpOauthProvider; read: string[]; change: string[] }
  | { type: 'token' };
export type McpApp = { label: string; about: string; url: string; auth: McpAppAuth };

const google = (scopes: string[]) => scopes.map((x) => `https://www.googleapis.com/auth/${x}`);
const SLACK_READ = [
  'search:read.public',
  'search:read.private',
  'search:read.mpim',
  'search:read.im',
  'search:read.files',
  'search:read.users',
  'channels:history',
  'groups:history',
  'mpim:history',
  'im:history',
  'channels:read',
  'groups:read',
  'mpim:read',
  'im:read',
  'users:read',
  'users:read.email',
  'files:read',
  'canvases:read',
  'reactions:read',
];
// `/mcp/v1self`: Google's address for clients that cannot show its approval forms. It leaves out
// the tools that need one, such as sending mail or sharing files.
export const MCP_APPS: Record<McpAppId, McpApp> = {
  gmail: {
    label: 'Gmail',
    about: 'Search and read mail; with changes, also drafts and labels',
    url: 'https://gmailmcp.googleapis.com/mcp/v1self',
    auth: {
      type: 'oauth',
      provider: 'google',
      read: google(['gmail.readonly']),
      change: google(['gmail.modify']),
    },
  },
  'google-drive': {
    label: 'Google Drive',
    about: 'Search and read files; with changes, also create files and edit the ones it created',
    url: 'https://drivemcp.googleapis.com/mcp/v1self',
    auth: {
      type: 'oauth',
      provider: 'google',
      read: google(['drive.readonly']),
      change: google(['drive.readonly', 'drive.file']),
    },
  },
  'google-calendar': {
    label: 'Google Calendar',
    about: 'Read events and find free times; with changes, also create and update events',
    url: 'https://calendarmcp.googleapis.com/mcp/v1self',
    auth: {
      type: 'oauth',
      provider: 'google',
      read: google([
        'calendar.calendarlist.readonly',
        'calendar.events.freebusy',
        'calendar.events.readonly',
      ]),
      change: google([
        'calendar.calendarlist.readonly',
        'calendar.events.freebusy',
        'calendar.events',
      ]),
    },
  },
  salesforce: {
    label: 'Salesforce',
    about: 'Query and search records; with changes, also create, update and delete them',
    // Read only, without a My Domain; see mcpAppUrl().
    url: 'https://api.salesforce.com/platform/mcp/v1/platform/sobject-reads',
    auth: { type: 'oauth', provider: 'salesforce', read: ['mcp_api'], change: ['mcp_api'] },
  },
  slack: {
    label: 'Slack',
    about: 'Search and read messages, files and canvases; with changes, also write as you',
    url: 'https://mcp.slack.com/mcp',
    auth: {
      type: 'oauth',
      provider: 'slack',
      read: SLACK_READ,
      change: [...SLACK_READ, 'chat:write', 'reactions:write', 'canvases:write'],
    },
  },
  monday: {
    label: 'monday.com',
    about: 'Boards, items and updates, with everything your API token may do',
    url: 'https://mcp.monday.com/mcp',
    auth: { type: 'token' },
  },
};

export const mcpAppProvider = (app: McpAppId) => {
  const { auth } = MCP_APPS[app];
  return auth.type === 'oauth' ? auth.provider : null;
};
export function mcpAppScopes(app: McpAppId, allowChanges: boolean) {
  const { auth } = MCP_APPS[app];
  if (auth.type !== 'oauth') return [];
  return allowChanges ? auth.change : auth.read;
}

/**
 * Salesforce only: which kind of org, its My Domain (`acme`, or `acme-dev-ed/develop` with the kind
 * of org), and a server other than the standard record ones.
 */
const serverPart = '(?:platform|custom)/[A-Za-z0-9_-]{1,100}';
const domainPart = '[a-z0-9-]{1,80}(?:/(?:develop|sandbox|scratch))?';
export const salesforceServerSchema = z
  .string()
  .regex(
    new RegExp(`^${serverPart}$`),
    'Use a server name such as platform/sobject-reads or custom/my_server',
  );
export const mcpAppOptionsSchema = z.object({
  environment: z.enum(['production', 'sandbox']).default('production'),
  domain: z
    .string()
    .regex(
      new RegExp(`^${domainPart}$`),
      'Use a My Domain name such as acme or acme-dev-ed/develop',
    )
    .nullable()
    .default(null),
  server: salesforceServerSchema.nullable().default(null),
});
export type McpAppOptions = z.infer<typeof mcpAppOptionsSchema>;

/** The servers the setup window offers; any other one is added by its name or address. */
export const SALESFORCE_SERVERS = [
  { name: 'platform/sobject-reads', label: 'SObject Reads', about: 'Query and search records' },
  {
    name: 'platform/sobject-mutations',
    label: 'SObject Mutations',
    about: 'Also create and update records, but not delete them',
  },
  {
    name: 'platform/sobject-all',
    label: 'SObject All',
    about: 'Also create, update and delete records',
  },
  {
    name: 'platform/headless',
    label: 'Salesforce',
    about: 'Setup, users, metadata, Apex and more. Can change the org itself',
  },
] as const;

/** The page a sign-in starts at: the org's own with a My Domain, else Salesforce's. */
export function salesforceLogin({ environment, domain }: McpAppOptions) {
  if (!domain) return `https://${environment === 'sandbox' ? 'test' : 'login'}.salesforce.com`;
  const [name, kind] = domain.split('/');
  return `https://${name}.${kind ? `${kind}.` : ''}my.salesforce.com`;
}

const SALESFORCE_API = 'https://api.salesforce.com/platform/mcp/v1/';
/** Reads what Salesforce Setup shows as a server's URL, or just its name; null = neither. */
export function parseSalesforceServer(
  text: string,
): { server: string; org: Pick<McpAppOptions, 'environment' | 'domain'> | null } | null {
  const value = text.trim();
  if (salesforceServerSchema.safeParse(value).success) return { server: value, org: null };
  const match = new RegExp(`^(?:(sandbox)/|d/(${domainPart})/)?(${serverPart})/?$`).exec(
    value.startsWith(SALESFORCE_API) ? value.slice(SALESFORCE_API.length) : '',
  );
  if (!match) return null;
  const [, sandbox, domain = null, server] = match;
  const test = sandbox || /\/(sandbox|scratch)$/.test(domain ?? '');
  return { server, org: { environment: test ? 'sandbox' : 'production', domain } };
}

/**
 * The server an app's requests go to; null for the apps with one address. Salesforce has no
 * read-only scope: a sign-in without changes gets the server that only reads.
 */
export function mcpAppServer(
  app: McpAppId,
  { server }: Pick<McpAppOptions, 'server'>,
  allowChanges: boolean,
) {
  if (app !== 'salesforce') return null;
  return server ?? `platform/${allowChanges ? 'sobject-all' : 'sobject-reads'}`;
}
export function mcpAppUrl(app: McpAppId, options: McpAppOptions, allowChanges: boolean) {
  const server = mcpAppServer(app, options, allowChanges);
  if (!server) return MCP_APPS[app].url;
  const { environment, domain } = options;
  const org = domain ? `d/${domain}/` : environment === 'sandbox' ? 'sandbox/' : '';
  return `${SALESFORCE_API}${org}${server}`;
}

/** A value the browser sealed to the runner's key. */
export const sealedValueSchema = z.object({ sealed: sealedSecretSchema, keyId: keyIdSchema });
export type SealedValue = z.infer<typeof sealedValueSchema>;
// What the browser seals. Each names what it is for, so the runner refuses it anywhere else.
export const mcpClientSchema = z.object({
  provider: mcpOauthProviderSchema,
  id: z.string().min(1),
  // A Salesforce agent may have none: PKCE protects its sign-in.
  secret: z.string().nullable(),
});
export const mcpAppTokenSchema = z.object({ app: mcpAppIdSchema, token: z.string().min(1) });

/**
 * `POST /mcp-servers/apps`. Without a client, the one of another app of the same provider is used.
 * Salesforce: `servers` adds one entry each, all of them connected by one sign-in; `sameOrgAs` is an
 * entry whose org and client they share.
 */
export const mcpAppCreateSchema = z.object({
  app: mcpAppIdSchema,
  client: sealedValueSchema.nullable().default(null),
  token: sealedValueSchema.nullable().default(null),
  options: mcpAppOptionsSchema.prefault({}),
  servers: z.array(salesforceServerSchema).max(20).default([]),
  sameOrgAs: z.guid().nullable().default(null),
});
/** `PUT /mcp-servers/:id/credential`: a new OAuth client or a new token. */
export const mcpAppCredentialSchema = sealedValueSchema;
export const mcpSignInRequestSchema = z.object({ allowChanges: z.boolean().default(false) });

/** What a run or a check carries for an app: ciphertext only the runner can open. */
export const mcpSignInSchema = z.object({
  app: mcpAppIdSchema,
  sealed: z.string(),
  keyId: z.string().nullable(),
  // Salesforce: which of the servers its sign-in was made for.
  server: salesforceServerSchema.nullish(),
});
export type McpSignIn = z.infer<typeof mcpSignInSchema>;
