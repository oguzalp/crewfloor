import { z } from 'zod';

/** Paused scopes only; "stop" is pause plus a one-shot cancel and is never stored. */
export const killSwitchSchema = z.object({
  all: z.boolean().default(false),
  agents: z.array(z.guid()).default([]),
  departments: z.array(z.guid()).default([]),
});
export type KillSwitch = z.infer<typeof killSwitchSchema>;

const killSwitchVerb = z.enum(['pause', 'stop', 'resume']);
export const killSwitchActionSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('all'), action: killSwitchVerb }),
  z.object({ scope: z.literal('agent'), id: z.guid(), action: killSwitchVerb }),
  z.object({ scope: z.literal('department'), id: z.guid(), action: killSwitchVerb }),
]);
export type KillSwitchAction = z.infer<typeof killSwitchActionSchema>;

/** Which switch holds work for this agent, broadest first; null = free. Agentless runs: only `all`. */
export function heldBy(
  state: KillSwitch,
  target: { agentId?: string | null; departmentId?: string | null },
): 'all' | 'department' | 'agent' | null {
  if (state.all) return 'all';
  if (target.departmentId && state.departments.includes(target.departmentId)) return 'department';
  if (target.agentId && state.agents.includes(target.agentId)) return 'agent';
  return null;
}

/** The state after `action`; ids stay unique so repeated pauses are idempotent. */
export function applyKillSwitchAction(state: KillSwitch, action: KillSwitchAction): KillSwitch {
  const on = action.action !== 'resume';
  if (action.scope === 'all') return { ...state, all: on };
  const key = action.scope === 'agent' ? 'agents' : 'departments';
  const rest = state[key].filter((id) => id !== action.id);
  return { ...state, [key]: on ? [...rest, action.id] : rest };
}
