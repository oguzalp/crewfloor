import { z } from 'zod';
import { keyIdSchema, sealedSecretSchema } from './sealed';

/**
 * #174: apps an agent reaches through their own hosted MCP server. The address and the scopes are
 * fixed here, on the API and the runner alike, so a stored credential only ever goes to its app.
 */
export const mcpOauthProviderSchema = z.enum(['google']);
export type McpOauthProvider = z.infer<typeof mcpOauthProviderSchema>;
export const MCP_OAUTH_PROVIDERS: Record<
  McpOauthProvider,
  { label: string; authorizeUrl: string }
> = {
  google: { label: 'Google', authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth' },
};

/** The id is also the default server name, which agent templates refer to. */
export const mcpAppIdSchema = z.enum(['gmail', 'google-drive', 'google-calendar', 'monday']);
export type McpAppId = z.infer<typeof mcpAppIdSchema>;
type McpAppAuth =
  // `read` is what a sign-in asks for; `change` replaces it when changes are allowed.
  | { type: 'oauth'; provider: McpOauthProvider; read: string[]; change: string[] }
  | { type: 'token' };
export type McpApp = { label: string; about: string; url: string; auth: McpAppAuth };

const google = (scopes: string[]) => scopes.map((x) => `https://www.googleapis.com/auth/${x}`);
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

/** A value the browser sealed to the runner's key. */
export const sealedValueSchema = z.object({ sealed: sealedSecretSchema, keyId: keyIdSchema });
export type SealedValue = z.infer<typeof sealedValueSchema>;
// What the browser seals. Each names what it is for, so the runner refuses it anywhere else.
export const mcpClientSchema = z.object({
  provider: mcpOauthProviderSchema,
  id: z.string().min(1),
  secret: z.string().min(1),
});
export const mcpAppTokenSchema = z.object({ app: mcpAppIdSchema, token: z.string().min(1) });

/** `POST /mcp-servers/apps`. Without a client, the one of another app of the same provider is used. */
export const mcpAppCreateSchema = z.object({
  app: mcpAppIdSchema,
  client: sealedValueSchema.nullable().default(null),
  token: sealedValueSchema.nullable().default(null),
});
/** `PUT /mcp-servers/:id/credential`: a new OAuth client or a new token. */
export const mcpAppCredentialSchema = sealedValueSchema;
export const mcpSignInRequestSchema = z.object({ allowChanges: z.boolean().default(false) });

/** What a run or a check carries for an app: ciphertext only the runner can open. */
export const mcpSignInSchema = z.object({
  app: mcpAppIdSchema,
  sealed: z.string(),
  keyId: z.string().nullable(),
});
export type McpSignIn = z.infer<typeof mcpSignInSchema>;
