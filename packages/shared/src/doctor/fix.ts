import { z } from 'zod';
import type { AgentInput } from '../agents';
import type { DoctorFinding, DoctorFix } from './types';

/** The MCP server, skill or subagent a finding names; tells apart one rule's findings on an agent. */
export function findingTarget(finding: Pick<DoctorFinding, 'evidence'>) {
  const { server, skill, subagent } = finding.evidence;
  const target = server ?? skill ?? subagent;
  return typeof target === 'string' ? target : undefined;
}

/** Names one finding in `POST /doctor/fix` and `/doctor/dismiss` (#145c). */
export const doctorFindingRefSchema = z
  .object({
    ruleId: z.string().min(1).max(100),
    agentId: z.guid(),
    target: z.string().min(1).max(300).optional(),
  })
  .strict();
export type DoctorFindingRef = z.infer<typeof doctorFindingRefSchema>;

export const isFinding = (ref: DoctorFindingRef, finding: DoctorFinding) =>
  finding.ruleId === ref.ruleId &&
  finding.agentId === ref.agentId &&
  findingTarget(finding) === ref.target;

/** A dismissal lasts while the agent's `updatedAt` is the one it was dismissed at. */
export const doctorDismissedSchema = doctorFindingRefSchema.extend({ updatedAt: z.string() });

type FixAgent = Pick<AgentInput, 'subagents' | 'mcpGrants' | 'skillIds' | 'skillPins'>;

/**
 * The agent update a fix makes, for `updateAgent` like an editor save. `id` is the MCP server or
 * skill id the fix names; a fix that would change nothing throws.
 */
export function doctorFixPatch(fix: DoctorFix, agent: FixAgent, id?: string): Partial<AgentInput> {
  const missing = (what: string) => new Error(`The agent no longer has ${what}`);
  switch (fix.kind) {
    case 'patch':
      return fix.patch;
    case 'subagent-model':
      if (!agent.subagents.some((s) => s.slug === fix.slug)) throw missing(`subagent ${fix.slug}`);
      return {
        subagents: agent.subagents.map((s) =>
          s.slug === fix.slug ? { ...s, model: fix.model } : s,
        ),
      };
    case 'remove-mcp-grant':
      if (!agent.mcpGrants.some((g) => g.serverId === id))
        throw missing(`MCP server ${fix.server}`);
      return { mcpGrants: agent.mcpGrants.filter((g) => g.serverId !== id) };
    case 'unassign-skill':
      if (!id || !agent.skillIds.includes(id)) throw missing(`skill ${fix.slug}`);
      return { skillIds: agent.skillIds.filter((x) => x !== id) };
    case 'manual':
      throw new Error('This finding has no automatic fix');
  }
}

/** What a fix replaced, kept on its activity event for Undo; subagents keep only slug and model. */
export const fixBeforeSchema = z
  .object({
    effort: z.string().nullable().optional(),
    model: z.string().optional(),
    subagents: z.array(z.object({ slug: z.string(), model: z.string().nullable() })).optional(),
    mcpGrants: z
      .array(z.object({ serverId: z.string(), tools: z.array(z.string()).nullable() }))
      .optional(),
    skillIds: z.array(z.string()).optional(),
    skillPins: z.record(z.string(), z.number()).optional(),
  })
  .strict();
export type FixBefore = z.infer<typeof fixBeforeSchema>;

export function fixBefore(
  patch: Partial<AgentInput>,
  agent: FixAgent & Pick<AgentInput, 'effort' | 'model'>,
) {
  const before: Record<string, unknown> = {};
  // `doctorFixPatch` only sets keys of FixAgent, effort and model; the schema refuses others.
  for (const key of Object.keys(patch) as (keyof typeof agent)[]) before[key] = agent[key];
  // Unassigning drops the skill's pin row, so Undo must bring the pin back too.
  if (patch.skillIds) before.skillPins = agent.skillPins;
  if (patch.subagents)
    before.subagents = agent.subagents.map(({ slug, model }) => ({ slug, model }));
  return fixBeforeSchema.parse(before);
}

/** The update that restores `before`; the agent must be as the fix left it. */
export function undoPatch(before: FixBefore, agent: FixAgent): Partial<AgentInput> {
  const { subagents, ...rest } = before;
  if (!subagents) return rest;
  const models = new Map(subagents.map((s) => [s.slug, s.model]));
  return {
    ...rest,
    subagents: agent.subagents.map((s) =>
      models.has(s.slug) ? { ...s, model: models.get(s.slug) ?? null } : s,
    ),
  };
}
