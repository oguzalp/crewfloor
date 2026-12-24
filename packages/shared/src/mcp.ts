import { z } from 'zod';
import { hostVariable, toolList } from './agents';
import { mcpSignInSchema } from './mcp-apps';

// No `__`: the SDK gate splits tool names on the `mcp__<server>__` prefix.
const serverName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use a lowercase name such as github')
  .refine((x) => !x.includes('__'), 'Server names cannot contain "__"');
const refs = (key: z.ZodString, example: string) =>
  z
    .record(key, hostVariable(example))
    .refine((x) => Object.keys(x).length <= 50, 'Use at most 50 references');
const httpUrl = z
  .string()
  .url()
  .max(2000)
  .refine((x) => /^https?:\/\//i.test(x), 'Use an http or https URL');

/** A registry entry. Env and header values stay on the runner host: only variable names are stored. */
export const mcpServerFieldsSchema = z.object({
  name: serverName,
  transport: z.enum(['stdio', 'http']).default('stdio'),
  command: z.string().trim().min(1).max(2000).nullable().default(null),
  args: z.array(z.string().max(2000)).max(50).default([]),
  url: httpUrl.nullable().default(null),
  envRefs: refs(
    z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, 'Use an environment variable name'),
    'GITHUB_TOKEN',
  ).default({}),
  headerRefs: refs(
    z.string().regex(/^[A-Za-z0-9-]{1,100}$/, 'Use an HTTP header name'),
    'API_KEY',
  ).default({}),
  bearerTokenRef: hostVariable('GITHUB_TOKEN').nullable().default(null),
  enabled: z.boolean().default(true),
});
export const mcpServerSchema = mcpServerFieldsSchema.superRefine((x, c) => {
  if (x.transport === 'stdio' && !x.command)
    c.addIssue({ code: 'custom', path: ['command'], message: 'A stdio server needs a command' });
  if (x.transport === 'http' && !x.url)
    c.addIssue({ code: 'custom', path: ['url'], message: 'An HTTP server needs a URL' });
});
export type McpServerInput = z.infer<typeof mcpServerSchema>;

const unique = (ids: string[]) => new Set(ids).size === ids.length;
/** Replaces every agent and department grant of one server. */
export const mcpAccessSchema = z.object({
  agents: z
    .array(z.object({ agentId: z.guid(), tools: toolList }))
    .max(500)
    .default([])
    .refine((x) => unique(x.map((g) => g.agentId)), 'Agents must be unique'),
  departments: z
    .array(z.object({ departmentId: z.guid(), tools: toolList }))
    .max(500)
    .default([])
    .refine((x) => unique(x.map((g) => g.departmentId)), 'Departments must be unique'),
});
export type McpAccess = z.infer<typeof mcpAccessSchema>;

/** Where discovery found a server; also the `source` of the imported copy. */
export const mcpDiscoverySources = ['claude-user', 'claude-project', 'codex-user'] as const;
/** One server found in a host config. Values are never carried: only refs, as in the registry. */
export const mcpCatalogEntrySchema = z.object({
  key: z.string().min(1).max(3000),
  source: z.enum(mcpDiscoverySources),
  origin: z.string().max(3000),
  // A literal value or a redacted arg/URL was replaced; the user confirms or re-points the ref.
  needsReview: z.boolean(),
  server: mcpServerSchema,
});
export type McpCatalogEntry = z.infer<typeof mcpCatalogEntrySchema>;
export const mcpCatalogSchema = z.object({
  servers: z.array(mcpCatalogEntrySchema).max(500),
  errors: z.array(z.string().max(1000)).max(50),
});
export type McpCatalog = z.infer<typeof mcpCatalogSchema>;

/** The `check-mcp` runner command: the registry entry, refs only. */
export const mcpCheckCommandSchema = z.object({
  id: z.guid(),
  server: mcpServerSchema,
  signIn: mcpSignInSchema.optional(),
});
export const mcpHealthResultSchema = z.object({
  health: z.enum(['ok', 'error']),
  tools: z.array(z.string().max(200)).max(1000).nullable(),
  error: z.string().max(4000).nullable(),
});
export type McpHealthResult = z.infer<typeof mcpHealthResultSchema>;
