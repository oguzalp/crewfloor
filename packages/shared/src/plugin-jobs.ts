import { z } from 'zod';
import { pluginAccessSchema, pluginContentsSchema, pluginReportSchema } from './plugins';

/** `name@list`, as Claude Code writes it; it starts with a letter or digit, so never a flag. */
export const pluginIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9.-]{0,99}@[A-Za-z0-9][\w.-]{0,199}$/, 'Not a plugin id');
const sha256 = z.string().regex(/^[a-f0-9]{64}$/, 'Not a SHA-256 value');

/** A plugin list: `owner/repository` on GitHub or an https address without a sign-in in it. */
export const pluginListSourceSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (x) => /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/.test(x) || isPlainHttps(x),
    'Use owner/repository or an https address without a user name or key',
  );
function isPlainHttps(value: string) {
  if (!/^https:\/\/\S+$/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password && !url.search;
}

/**
 * What the person saw when they said yes: the plugin's files, or the command that fetches them.
 * The runner looks again and stops when it is no longer the same.
 */
export const pluginSeenSchema = z.union([
  z.object({ digest: sha256 }).strict(),
  z.object({ commandSha256: sha256 }).strict(),
]);
export type PluginSeen = z.infer<typeof pluginSeenSchema>;

const change = { pluginId: pluginIdSchema, seen: pluginSeenSchema };
const jobs = [
  z.object({ op: z.literal('search'), query: z.string().trim().max(200) }),
  z.object({ op: z.literal('inspect'), pluginId: pluginIdSchema }),
  z.object({ op: z.literal('update'), ...change }),
  z.object({ op: z.literal('uninstall'), pluginId: pluginIdSchema }),
  z.object({ op: z.literal('add-list'), source: pluginListSourceSchema }),
] as const;

/** The work the runner does with `claude plugin …` (#4). */
export const pluginCommandSchema = z.discriminatedUnion('op', [
  ...jobs,
  z.object({ op: z.literal('install'), ...change }),
]);
export type PluginCommand = z.infer<typeof pluginCommandSchema>;

/** A person's request; an install also says who may use the plugin. */
export const pluginJobSchema = z.discriminatedUnion('op', [
  ...jobs,
  z.object({
    op: z.literal('install'),
    ...change,
    access: pluginAccessSchema.extend({ allAgents: z.boolean().default(false) }),
  }),
]);
export type PluginJob = z.infer<typeof pluginJobSchema>;

export const pluginMatchSchema = z.object({
  id: pluginIdSchema,
  name: z.string().max(100),
  marketplace: z.string().max(200),
  description: z.string().max(1000),
  installed: z.boolean(),
});
export type PluginMatch = z.infer<typeof pluginMatchSchema>;

/** What a plugin brings and runs, read from its files before it is installed. */
export const pluginPreviewSchema = z.object({
  id: pluginIdSchema,
  version: z.string().max(100).nullable(),
  description: z.string().max(2000),
  author: z.string().max(200).nullable(),
  /** Null when a command makes the plugin: its files exist only after that command ran. */
  contents: pluginContentsSchema.nullable(),
  /** Commands and addresses of its hooks and servers, or the command that makes the plugin. */
  runs: z.array(z.string().max(500)).max(100),
  seen: pluginSeenSchema,
});
export type PluginPreview = z.infer<typeof pluginPreviewSchema>;

export const PLUGIN_SEARCH_LIMIT = 30;
export const pluginResultSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('search'),
    plugins: z.array(pluginMatchSchema).max(PLUGIN_SEARCH_LIMIT),
    total: z.number().int().min(0),
    lists: z.array(z.string().max(200)).max(200),
  }),
  z.object({ op: z.literal('inspect'), preview: pluginPreviewSchema }),
  z.object({ op: z.literal('add-list'), name: z.string().max(200) }),
  z.object({
    op: z.enum(['install', 'update', 'uninstall']),
    pluginId: pluginIdSchema,
    report: pluginReportSchema,
  }),
]);
export type PluginResult = z.infer<typeof pluginResultSchema>;
/** The runner's answer to one job. */
export const pluginAnswerSchema = z.union([
  z.object({ result: pluginResultSchema }),
  z.object({ error: z.string().min(1).max(2000) }),
]);
export type PluginAnswer = z.infer<typeof pluginAnswerSchema>;

/** Names people know for Anthropic's two lists; any other list shows its own name. */
const listNames: Record<string, string> = {
  'anthropic-plugin-directory': "Anthropic's plugin directory",
  'claude-plugins-official': "Anthropic's official list",
};
export const pluginListName = (marketplace: string) => listNames[marketplace] ?? marketplace;
