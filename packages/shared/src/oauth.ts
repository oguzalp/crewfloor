import { z } from 'zod';
import { GITLAB_COM } from './code-host';
import { credentialCarrierSchema, keyIdSchema, sealedSecretSchema } from './sealed';
import {
  MCP_OAUTH_PROVIDERS,
  mcpAppIdSchema,
  mcpAppOptionsSchema,
  mcpOauthProviderSchema,
  salesforceServerSchema,
  sealedValueSchema,
} from './mcp-apps';

/**
 * #9: OAuth connections. The runner holds the client secret and the PKCE verifier, exchanges the
 * code and refreshes the tokens; the API only ever stores them sealed to the runner key.
 */
export const oauthProviderSchema = z.enum([
  'linear',
  'asana',
  'notion',
  'jira',
  'gitlab',
  'bitbucket',
]);
export type OauthProvider = z.infer<typeof oauthProviderSchema>;

type OauthKind =
  'linear_key' | 'asana_token' | 'notion_token' | 'jira_token' | 'gitlab_token' | 'bitbucket_token';
/** `kind`: the connection an OAuth sign-in makes, the same one a pasted key makes. */
export const OAUTH_PROVIDERS: Record<
  OauthProvider,
  {
    label: string;
    kind: OauthKind;
    authorizeUrl: string;
  }
> = {
  linear: {
    label: 'Linear',
    kind: 'linear_key',
    authorizeUrl: 'https://linear.app/oauth/authorize',
  },
  asana: {
    label: 'Asana',
    kind: 'asana_token',
    authorizeUrl: 'https://app.asana.com/-/oauth_authorize',
  },
  notion: {
    label: 'Notion',
    kind: 'notion_token',
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
  },
  jira: {
    label: 'Jira',
    kind: 'jira_token',
    authorizeUrl: 'https://auth.atlassian.com/authorize',
  },
  // #77: a self-managed GitLab has its own address; see oauthAuthorizeUrl().
  gitlab: {
    label: 'GitLab',
    kind: 'gitlab_token',
    authorizeUrl: `${GITLAB_COM}/oauth/authorize`,
  },
  bitbucket: {
    label: 'Bitbucket',
    kind: 'bitbucket_token',
    authorizeUrl: 'https://bitbucket.org/site/oauth2/authorize',
  },
};

/** Every provider a sign-in can go to: those of connections and those of MCP apps (#174). */
export const signInProviderSchema = z.enum([
  ...oauthProviderSchema.options,
  ...mcpOauthProviderSchema.options,
]);
export type SignInProvider = z.infer<typeof signInProviderSchema>;
const signInPages: Record<SignInProvider, { label: string; authorizeUrl: string }> = {
  ...OAUTH_PROVIDERS,
  ...MCP_OAUTH_PROVIDERS,
};
export const signInLabel = (provider: SignInProvider) => signInPages[provider].label;

/** The provider's sign-in page; `baseUrl` is the GitLab instance or the Salesforce login page. */
export const oauthAuthorizeUrl = (provider: SignInProvider, baseUrl: string | null) =>
  provider === 'gitlab' && baseUrl
    ? `${baseUrl}/oauth/authorize`
    : provider === 'salesforce' && baseUrl
      ? `${baseUrl}/services/oauth2/authorize`
      : signInPages[provider].authorizeUrl;

export const oauthCallbackPath = (provider: SignInProvider) => `/api/v1/oauth/callback/${provider}`;

/** `POST /oauth/:provider/start`: a new connection, or new tokens for an existing one. */
export const oauthStartRequestSchema = z.object({
  connectionId: z.guid().nullable().default(null),
});

/** #77: the GitLab instance the runner signs in to; null for every other provider. */
const baseUrlSchema = z.url().max(500).nullable().default(null);
const errorSchema = z.object({ error: z.string().min(1) });
/** The `oauth.start` runner command and its answer. */
export const oauthStartCommandSchema = z.object({
  attemptId: z.guid(),
  provider: signInProviderSchema,
  redirectUri: z.url(),
  // #174: a sign-in for an MCP app, with your own OAuth client sealed to the runner.
  mcp: z
    .object({
      app: mcpAppIdSchema,
      allowChanges: z.boolean(),
      client: sealedValueSchema,
      options: mcpAppOptionsSchema.prefault({}),
      // Every server of the org the sign-in is for (Salesforce).
      servers: z.array(salesforceServerSchema).default([]),
    })
    .optional(),
});
export type OauthStartCommand = z.infer<typeof oauthStartCommandSchema>;
export const oauthStartResultSchema = z.union([
  z.object({
    authorizeUrl: z.url().max(4000),
    state: z.string().regex(/^[\w-]{32,100}$/),
    baseUrl: baseUrlSchema,
  }),
  errorSchema,
]);
export type OauthStartResult = z.infer<typeof oauthStartResultSchema>;

/** The `oauth.exchange` runner command: the one-time code the provider sent back. */
export const oauthExchangeCommandSchema = oauthStartCommandSchema.extend({
  code: z.string().min(1).max(2000),
});
export type OauthExchangeCommand = z.infer<typeof oauthExchangeCommandSchema>;
/** Sealed tokens of one authorization (`grantId`); a refresh keeps the grant. */
export const oauthTokensSchema = z.object({
  grantId: z.guid(),
  sealed: sealedSecretSchema,
  keyId: keyIdSchema,
  expiresAt: z.iso.datetime().nullable(),
  scopes: z.string().max(1000),
});
export type OauthTokens = z.infer<typeof oauthTokensSchema>;
export const oauthExchangeResultSchema = z.union([
  oauthTokensSchema.extend({
    accountLabel: z.string().max(300).nullable(),
    baseUrl: baseUrlSchema,
  }),
  errorSchema,
]);
export type OauthExchangeResult = z.infer<typeof oauthExchangeResultSchema>;

/** The `oauth.revoke` runner command, queued when an OAuth connection is removed. */
export const oauthRevokeCommandSchema = z.object({ connection: credentialCarrierSchema });

/** `GET /oauth/:provider/setup`: what the setup steps in Settings show. */
export type OauthSetup = { redirectUri: string };

/** The runner's `.env` variables for your own OAuth app. */
export const oauthClientVars = (provider: OauthProvider) => {
  const prefix = `${provider.toUpperCase()}_OAUTH_CLIENT`;
  return { id: `${prefix}_ID`, secret: `${prefix}_SECRET` };
};

/** A sign-in's progress as the Connections page polls it. */
export type OauthAttempt = {
  id: string;
  provider: SignInProvider;
  status: 'starting' | 'waiting' | 'exchanging' | 'done' | 'failed';
  authorizeUrl: string | null;
  connectionId: string | null;
  mcpServerId: string | null;
  error: string | null;
};
