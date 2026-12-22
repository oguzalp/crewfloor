import { z } from 'zod';
import { credentialCarrierSchema, keyIdSchema, sealedSecretSchema } from './sealed';

/**
 * #9: OAuth connections. The runner holds the client secret and the PKCE verifier, exchanges the
 * code and refreshes the tokens; the API only ever stores them sealed to the runner key.
 */
export const oauthProviderSchema = z.enum(['linear', 'asana', 'notion', 'jira']);
export type OauthProvider = z.infer<typeof oauthProviderSchema>;

/** `kind`: the connection an OAuth sign-in makes, the same one a pasted key makes. */
export const OAUTH_PROVIDERS: Record<
  OauthProvider,
  {
    label: string;
    kind: 'linear_key' | 'asana_token' | 'notion_token' | 'jira_token';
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
};

export const oauthCallbackPath = (provider: OauthProvider) => `/api/v1/oauth/callback/${provider}`;

/** `POST /oauth/:provider/start`: a new connection, or new tokens for an existing one. */
export const oauthStartRequestSchema = z.object({
  connectionId: z.guid().nullable().default(null),
});

const errorSchema = z.object({ error: z.string().min(1) });
/** The `oauth.start` runner command and its answer. */
export const oauthStartCommandSchema = z.object({
  attemptId: z.guid(),
  provider: oauthProviderSchema,
  redirectUri: z.url(),
});
export const oauthStartResultSchema = z.union([
  z.object({ authorizeUrl: z.url().max(4000), state: z.string().regex(/^[\w-]{32,100}$/) }),
  errorSchema,
]);
export type OauthStartResult = z.infer<typeof oauthStartResultSchema>;

/** The `oauth.exchange` runner command: the one-time code the provider sent back. */
export const oauthExchangeCommandSchema = oauthStartCommandSchema.extend({
  code: z.string().min(1).max(2000),
});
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
  oauthTokensSchema.extend({ accountLabel: z.string().max(300).nullable() }),
  errorSchema,
]);
export type OauthExchangeResult = z.infer<typeof oauthExchangeResultSchema>;

/** The `oauth.revoke` runner command, queued when an OAuth connection is removed. */
export const oauthRevokeCommandSchema = z.object({ connection: credentialCarrierSchema });

/** A sign-in's progress as the Connections page polls it. */
export type OauthAttempt = {
  id: string;
  provider: OauthProvider;
  status: 'starting' | 'waiting' | 'exchanging' | 'done' | 'failed';
  authorizeUrl: string | null;
  connectionId: string | null;
  error: string | null;
};
