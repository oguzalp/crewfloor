import { z } from 'zod';
import {
  agentFieldsSchema,
  agentNameMaxLength,
  agentSchema,
  permissionsSchema,
  runtimeDefaults,
} from './agents';
import builtIn from './agent-templates.json' with { type: 'json' };

/** What a built-in template sets; the install-specific references are resolved when hiring. */
export const templateFieldsSchema = agentFieldsSchema.omit({
  name: true,
  departmentId: true,
  reportsTo: true,
  connectionId: true,
  skillIds: true,
  skillPins: true,
  mcpGrants: true,
  pluginIds: true,
  disabledPluginIds: true,
  disabledSkillIds: true,
});
const builtInTemplateSchema = z.object({
  label: z.string().min(1).max(100),
  /** Department name, resolved against the install's departments. */
  department: z.string().min(1).max(100),
  /** Skill slugs, resolved against installed skills; missing ones are skipped. */
  skillSlugs: z.array(z.string()),
  /** MCP server names, resolved against the install's registry; missing ones are skipped. */
  mcpServers: z.array(z.string()),
  // Without permissions in the JSON, a template starts with its runtime's built-in defaults.
  fields: templateFieldsSchema
    .extend({ permissions: permissionsSchema.optional() })
    .transform((f) => ({
      ...f,
      permissions: f.permissions ?? runtimeDefaults[f.runtime].permissions,
    })),
});
const packSchema = z.object({
  label: z.string().min(1).max(100),
  /** Created when no department has this name; every agent of the pack joins it. */
  department: z.string().min(1).max(100),
  templates: z.array(z.string()).min(1).max(10),
});
export const builtInTemplatesSchema = z
  .object({
    version: z.number().int().positive(),
    templates: z.record(z.string(), builtInTemplateSchema),
    packs: z.record(z.string(), packSchema),
  })
  .superRefine((x, c) => {
    for (const [key, t] of Object.entries(x.templates)) {
      // Template defaults must pass the full agent contract (catalog models, efforts, …).
      const agent = agentSchema.safeParse({ ...t.fields, name: 'Template check' });
      if (!agent.success)
        c.addIssue({ code: 'custom', path: ['templates', key], message: agent.error.message });
      // Effort is explicit and bounded: `max` spends without limit on every run (#144).
      if (!t.fields.effort || t.fields.effort === 'max')
        c.addIssue({
          code: 'custom',
          path: ['templates', key],
          message: 'Set an effort below max',
        });
    }
    for (const [key, pack] of Object.entries(x.packs))
      for (const name of pack.templates)
        if (!(name in x.templates))
          c.addIssue({ code: 'custom', path: ['packs', key], message: `Unknown template ${name}` });
  });
export type AgentTemplate = z.infer<typeof builtInTemplateSchema>;
export type AgentPack = z.infer<typeof packSchema>;

/** Product seed data, versioned in agent-templates.json; parsed once so a bad edit fails loudly. */
export const builtInTemplates = builtInTemplatesSchema.parse(builtIn);
export const agentTemplates: Record<string, AgentTemplate> = builtInTemplates.templates;
export const agentPacks: Record<string, AgentPack> = builtInTemplates.packs;
export type AgentTemplateKey = string;

/** A saved template keeps every agent setting except its identity (the name). */
export const templateDataSchema = agentFieldsSchema.omit({ name: true });
export const saveTemplateSchema = z.object({
  agentId: z.guid(),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(''),
});
/** One hire: every agent is created, in `department` when given (created if missing), or none. */
export const hireSchema = z.object({
  department: z.string().trim().min(1).max(100).nullable().default(null),
  agents: z.array(agentSchema).min(1).max(10),
});

/** `base`, or the first free `base 2`, `base 3`, … (case-insensitive), cut to the name limit. */
export function proposeName(base: string, taken: string[]) {
  const used = new Set(taken.map((x) => x.toLowerCase()));
  const trimmed = base.trim().slice(0, agentNameMaxLength).trim();
  if (!used.has(trimmed.toLowerCase())) return trimmed;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const name = trimmed.slice(0, agentNameMaxLength - suffix.length).trimEnd() + suffix;
    if (!used.has(name.toLowerCase())) return name;
  }
}
