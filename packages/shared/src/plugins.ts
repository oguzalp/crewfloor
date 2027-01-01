import { z } from 'zod';
import { parse } from 'yaml';

// No `_`: Claude Code names plugin MCP tools `mcp__plugin_<plugin>_<server>__<tool>`, so the run's
// tool gate can match a plugin by prefix only when its name cannot contain the separator.
export const pluginNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/, 'Plugin names use letters, digits, dots and dashes');
const names = z.array(z.string().max(200)).max(200);

/** What a plugin carries, from its folder; skill front matter is the only file content sent. */
export const pluginContentsSchema = z.object({
  skills: z
    .array(z.object({ name: z.string().max(200), description: z.string().max(2000) }))
    .max(200),
  agents: names,
  commands: names,
  // Hook event names, such as SessionStart.
  hooks: names,
  mcpServers: names,
});
export type PluginContents = z.infer<typeof pluginContentsSchema>;

/** Hooks run code on the host and MCP servers add tool schemas, so such a plugin needs a grant. */
export const isHeavyPlugin = (c: PluginContents) => c.hooks.length > 0 || c.mcpServers.length > 0;

/** One user-scope plugin from Claude Code's installed-plugins registry on the runner host. */
export const hostPluginSchema = z.object({
  name: pluginNameSchema,
  marketplace: z.string().min(1).max(200),
  version: z.string().max(100).nullable(),
  path: z.string().min(1).max(3000),
  contents: pluginContentsSchema,
});
export type HostPlugin = z.infer<typeof hostPluginSchema>;
/** `plugins: null`: the registry could not be read, so the stored list is kept as it was. */
export const pluginReportSchema = z.object({
  plugins: z.array(hostPluginSchema).max(500).nullable(),
  errors: z.array(z.string().max(1000)).max(50),
  // #4: newest version per `name@list`, from the last update check; absent when none was made.
  latest: z.record(z.string().max(310), z.string().max(100)).optional(),
});
export type PluginReport = z.infer<typeof pluginReportSchema>;

const ids = (label: string) =>
  z
    .array(z.guid())
    .max(500)
    .default([])
    .refine((x) => new Set(x).size === x.length, `${label} must be unique`);
/** Replaces every agent and department grant of one plugin. */
export const pluginAccessSchema = z.object({
  agentIds: ids('Agents'),
  departmentIds: ids('Departments'),
});
/** `global`: a light plugin is available to every agent; heavy plugins always need a grant. */
export const pluginSettingsSchema = z
  .object({ enabled: z.boolean(), global: z.boolean() })
  .partial()
  .strict();

/** A plugin a Claude run loads, by its folder on the runner host. */
export type RunPlugin = { name: string; path: string; version?: string | null };

const optionalText = z.unknown().transform((x) => (typeof x === 'string' ? x : undefined));
const frontMatterSchema = z.object({ name: optionalText, description: optionalText });
/** Name and description from a SKILL.md front matter; lenient, since plugins ship their own. */
export function skillFrontMatter(content: string): { name?: string; description?: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  const meta = frontMatterSchema.safeParse(match ? parse(match[1]) : null);
  return meta.success ? meta.data : {};
}
