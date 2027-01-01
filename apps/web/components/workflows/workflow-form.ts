import {
  heldBy,
  killSwitchSchema,
  pickReason,
  rankAgents,
  WORK_PROMPT,
  workflowSchema,
  type Target,
  type TaskStatus,
  type WorkflowStep,
} from '@crewfloor/shared';

type Row = Record<string, any>;
export type StepRow = WorkflowStep & { id: string; position: number };
export type WorkflowRow = {
  id: string;
  name: string;
  projectId: string;
  trigger: { status: TaskStatus; sourceId?: string } | null;
  enabled: boolean;
  loopLimit: number;
  maxDepth: number | null;
  unattended?: boolean;
  maxDenials?: number;
  permissionReview?: 'deny' | 'auto';
  steps: StepRow[];
  /** #222: made by Run goal so that this agent alone does the tasks. */
  singleAgentId?: string | null;
  // #285: archived workflows are off and listed apart.
  archivedAt?: string | null;
  mergeProblem?: string | null; // #276
  /** #239: how many tasks finished it and the last one, with the list and one workflow's read. */
  finished?: {
    count: number;
    last: {
      taskId: string;
      title: string;
      externalUrl: string | null;
      status: string;
      finishedAt: string;
    } | null;
  };
};
export type WorkflowForm = {
  name: string;
  projectId: string;
  // '' = no trigger: the workflow starts only through the API or a batch.
  status: TaskStatus | '';
  sourceId: string;
  enabled: boolean;
  loopLimit: number;
  maxDepth: number | null;
  unattended: boolean;
  maxDenials: number;
  permissionReview: 'deny' | 'auto';
  steps: WorkflowStep[];
};

export const newStep = (n: number): WorkflowStep => ({
  name: `Step ${n}`,
  targetKind: 'role',
  target: '',
  promptTemplate: WORK_PROMPT,
  transition: { on_complete: { end: true } },
  approvalBefore: false,
});

/** Moves step `i` one place up (-1) or down (1). */
export function swapSteps<T>(steps: T[], i: number, delta: -1 | 1) {
  const next = [...steps];
  [next[i], next[i + delta]] = [next[i + delta]!, next[i]!];
  return next;
}

export function workflowToForm(w: WorkflowRow | null, projectId: string): WorkflowForm {
  if (!w)
    return {
      name: '',
      projectId,
      status: '',
      sourceId: '',
      enabled: false,
      loopLimit: 3,
      maxDepth: null,
      unattended: false,
      maxDenials: 5,
      permissionReview: 'deny',
      steps: [newStep(1)],
    };
  return {
    name: w.name,
    projectId: w.projectId,
    status: w.trigger?.status ?? '',
    sourceId: w.trigger?.sourceId ?? '',
    enabled: w.enabled,
    loopLimit: w.loopLimit,
    maxDepth: w.maxDepth,
    unattended: w.unattended ?? false,
    maxDenials: w.maxDenials ?? 5,
    permissionReview: w.permissionReview ?? 'deny',
    // #133: ids go back with the save, so a renamed step keeps its history.
    steps: w.steps.map(({ position: _p, ...step }) => step),
  };
}

const fieldKey = (path: PropertyKey[]) =>
  path[0] === 'steps' && typeof path[1] === 'number' ? `steps.${path[1]}` : String(path[0] ?? '');

/** The shared contract's verdict: the body to send, or messages keyed by field (`steps.<i>` per step). */
export function validateForm(f: WorkflowForm) {
  const trigger = f.status
    ? { status: f.status, ...(f.sourceId && { sourceId: f.sourceId }) }
    : null;
  const {
    name,
    projectId,
    enabled,
    loopLimit,
    maxDepth,
    unattended,
    maxDenials,
    permissionReview,
    steps,
  } = f;
  const parsed = workflowSchema.safeParse({
    name,
    projectId,
    trigger,
    enabled,
    loopLimit,
    maxDepth,
    unattended,
    maxDenials,
    permissionReview,
    steps,
  });
  if (parsed.success) return { body: parsed.data, errors: null };
  const errors: Record<string, string> = {};
  for (const { path, message } of parsed.error.issues) {
    const key = fieldKey(path);
    if (!errors[key]?.includes(message))
      errors[key] = errors[key] ? `${errors[key]}; ${message}` : message;
  }
  return { body: null, errors };
}

/** A transition target as one select value: '' (none), 'end', 'escalate', 'step:<n>' or 'back:<n>'. */
export const encodeTarget = (t: Target | undefined) =>
  !t
    ? ''
    : 'end' in t
      ? 'end'
      : 'escalate' in t
        ? 'escalate'
        : 'step' in t
          ? `step:${t.step}`
          : `back:${t.back}`;
export const decodeTarget = (v: string): Target | undefined =>
  v === 'end'
    ? { end: true }
    : v === 'escalate'
      ? { escalate: true }
      : v.startsWith('step:')
        ? { step: v.slice(5) }
        : v.startsWith('back:')
          ? { back: v.slice(5) }
          : undefined;

const ACTIVE = ['queued', 'dispatching', 'running', 'waiting_approval'];

/**
 * The agent a role step would get now, ranked like the server's pickAgent().
 * shortcut: counts only the snapshot's latest 200 runs; ask the API if busy agents look idle.
 */
export function rolePick(role: string, agents: Row[], runs: Row[], killSwitch: unknown) {
  const held = killSwitchSchema.parse(killSwitch ?? {});
  const candidates = agents
    .filter((a) => a.role === role && !a.archivedAt)
    .filter((a) => !heldBy(held, { agentId: a.id, departmentId: a.departmentId }))
    .map((a) => {
      const own = runs.filter((r) => r.agentId === a.id);
      return {
        id: a.id as string,
        name: a.name as string,
        cap: a.maxConcurrentRuns as number,
        active: own.filter((r) => ACTIVE.includes(r.status)).length,
        lastRunAt: (own[0]?.createdAt as string | undefined) ?? null,
      };
    });
  const [first] = rankAgents(candidates);
  return first ? `${first.name} (${pickReason(first)})` : null;
}

/** "Review in GitHub issues", or how the workflow starts without a trigger. */
export function triggerSummary(w: WorkflowRow, sources: Row[]) {
  if (!w.trigger) return 'Started manually or by a batch';
  const source = sources.find((s) => s.id === w.trigger?.sourceId);
  const status = w.trigger.status.replace('_', ' ');
  return `Tasks in ${status}${source ? ` from ${source.name}` : ' from any source'}`;
}
