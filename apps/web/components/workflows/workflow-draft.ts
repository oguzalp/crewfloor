import type { WorkflowStep } from '@crewfloor/shared';
import { orderSteps, unreachableKeys, type DraftStep } from './workflow-graph';
import { newStep, validateForm, workflowToForm, type WorkflowRow } from './workflow-form';

type Row = Record<string, any>;
export type StepKind = WorkflowStep['targetKind'];

/** #133: a saved workflow's steps as a canvas draft, keyed by step id. */
export const toDraft = (w: WorkflowRow): DraftStep[] =>
  w.steps.map((s) => ({
    key: s.id,
    id: s.id,
    name: s.name,
    targetKind: s.targetKind,
    target: s.target,
    promptTemplate: s.promptTemplate,
    transition: s.transition,
    approvalBefore: s.approvalBefore,
    ...(s.branches ? { branches: s.branches } : {}),
    canvas: s.canvas ?? null,
  }));

/** A name like "Step 3" that no step uses yet. */
export function freshName(steps: DraftStep[], base = 'Step') {
  const names = new Set(steps.map((s) => s.name));
  let n = steps.length + 1;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** What the steps of Crewfloor's own store as their target, which nothing reads. */
export const NO_AGENT_TARGET = { open_pr: 'open', merge_gate: 'merge' } as const;

let created = 0;
/** A new step of one kind, unconnected, with the defaults the list editor uses. */
export function newDraftStep(kind: StepKind, steps: DraftStep[], agents: Row[]): DraftStep {
  const base = newStep(steps.length + 1);
  const shared = { ...base, key: `new-${++created}`, name: freshName(steps), targetKind: kind };
  if (kind === 'merge_gate' || kind === 'open_pr')
    return { ...shared, target: NO_AGENT_TARGET[kind], promptTemplate: '' };
  if (kind === 'parallel') return { ...shared, ...parallelDefaults() };
  if (kind === 'branch')
    return {
      ...shared,
      target: 'branch',
      promptTemplate: '',
      transition: { on_label: { label: '', yes: { end: true }, no: { end: true } } },
    };
  return { ...shared, target: kind === 'agent' ? (agents[0]?.id ?? '') : '' };
}

/** #139: what a step turned parallel starts with: two role branches and a joined status. */
export const parallelDefaults = (): Partial<WorkflowStep> & { target: string } => ({
  target: 'parallel',
  promptTemplate: '',
  branches: ['Branch A', 'Branch B'].map((name) => ({
    name,
    targetKind: 'role' as const,
    target: '',
    promptTemplate: 'Check {{task.title}}:\n\n{{handoff}}',
  })),
  transition: { on_outcome: { success: { end: true }, failed: { end: true } } },
});

/**
 * The draft in saved order, checked by the shared contract: the body to PUT, or messages per step
 * key and for the workflow, plus the steps no route reaches.
 */
export function checkDraft(w: WorkflowRow, draft: DraftStep[]) {
  const ordered = orderSteps(draft);
  const form = {
    ...workflowToForm(w, w.projectId),
    steps: ordered.map(({ key: _key, ...step }) => step),
  };
  const { body, errors } = validateForm(form);
  const byStep = new Map<string, string>();
  let general: string | null = null;
  for (const [field, message] of Object.entries(errors ?? {})) {
    const index = /^steps\.(\d+)/.exec(field)?.[1];
    const key = index === undefined ? null : ordered[Number(index)]?.key;
    if (key) byStep.set(key, byStep.has(key) ? `${byStep.get(key)}; ${message}` : message);
    else general = general ? `${general}; ${message}` : message;
  }
  return { body, ordered, byStep, general, unreachable: unreachableKeys(draft) };
}
