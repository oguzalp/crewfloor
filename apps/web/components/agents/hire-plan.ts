import {
  agentPacks,
  agentTemplates,
  proposeName,
  runtimeCatalog,
  type AgentInput,
  type Runtime,
} from '@crewfloor/shared';
import { fromForm, templateForm, type FormContext } from './agent-form';

/** A row of `agent_templates`: `data` is every agent field except the name. */
export type SavedTemplate = { id: string; name: string; data: Omit<AgentInput, 'name'> };
/** One agent to hire: `build` turns the chosen name into the API body. */
export type HireSlot = { label: string; runtime: Runtime; build: (name: string) => AgentInput };
export type HirePlan = { department: string | null; slots: HireSlot[] };

/** Select options: `pack:<key>`, `template:<key>` and `saved:<id>`, grouped as shown. */
export function hireChoices(saved: SavedTemplate[]) {
  return [
    {
      group: 'Department packs',
      options: Object.entries(agentPacks).map(([key, p]) => ({
        value: `pack:${key}`,
        label: `${p.label} (${p.templates.map((t) => agentTemplates[t].label).join(', ')})`,
      })),
    },
    {
      group: 'Templates',
      options: Object.entries(agentTemplates).map(([key, t]) => ({
        value: `template:${key}`,
        label: t.label,
      })),
    },
    {
      group: 'Saved templates',
      options: saved.map((t) => ({ value: `saved:${t.id}`, label: t.name })),
    },
  ].filter((g) => g.options.length);
}

const builtInSlot = (key: string, ctx: FormContext): HireSlot => ({
  label: agentTemplates[key].label,
  runtime: agentTemplates[key].fields.runtime,
  build: (name) => fromForm(templateForm(key, name, ctx).form),
});

export function hirePlan(choice: string, saved: SavedTemplate[], ctx: FormContext): HirePlan {
  const split = choice.indexOf(':');
  const kind = choice.slice(0, split);
  const key = choice.slice(split + 1);
  if (kind === 'pack' && agentPacks[key])
    return {
      department: agentPacks[key].department,
      slots: agentPacks[key].templates.map((t) => builtInSlot(t, ctx)),
    };
  if (kind === 'template' && agentTemplates[key])
    return { department: null, slots: [builtInSlot(key, ctx)] };
  const template = saved.find((t) => t.id === key);
  if (kind === 'saved' && template)
    return {
      department: null,
      slots: [
        {
          label: template.name,
          runtime: template.data.runtime,
          build: (name) => ({ ...template.data, name }),
        },
      ],
    };
  return { department: null, slots: [] };
}

/** Each slot's label, numbered past active agents and the names proposed before it. */
export function defaultNames(slots: HireSlot[], agents: { name: string; archivedAt: unknown }[]) {
  const taken = agents.filter((a) => !a.archivedAt).map((a) => a.name);
  return slots.map((slot) => {
    const name = proposeName(slot.label, taken);
    taken.push(name);
    return name;
  });
}

/** Labels of slots whose runtime has no connection yet. */
export function missingConnections(slots: HireSlot[], connections: { kind: string }[]) {
  return slots
    .filter(
      (slot) =>
        !connections.some((c) =>
          (runtimeCatalog[slot.runtime].connections as string[]).includes(c.kind),
        ),
    )
    .map((slot) => slot.label);
}
