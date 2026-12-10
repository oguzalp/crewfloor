import { z } from 'zod';

/** What a personal token may do on `/mcp` (#177). `approvals:decide` is opt-in. */
export const apiTokenScopes = ['read', 'tasks:write', 'runs:write', 'approvals:decide'] as const;
export const apiTokenScopeSchema = z.enum(apiTokenScopes);
export type ApiTokenScope = z.infer<typeof apiTokenScopeSchema>;

export const createApiTokenSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z
      .array(apiTokenScopeSchema)
      .min(1)
      .max(apiTokenScopes.length)
      .default(['read', 'tasks:write', 'runs:write'])
      .transform((x) => [...new Set(x)]),
    // null = never expires; 90 days unless the user picks otherwise.
    expiresInDays: z.number().int().min(1).max(3650).nullable().default(90),
  })
  .strict();
export type CreateApiToken = z.input<typeof createApiTokenSchema>;

/** A token as the API lists it: never the raw token or its hash. */
export interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiTokenScope[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}
/** The create response: the raw token, shown once. */
export interface CreatedApiToken extends ApiToken {
  token: string;
}
