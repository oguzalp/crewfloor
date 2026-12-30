import {
  agentTemplates,
  terminal,
  type CeoQuestion,
  type PlanGoal,
  type PlanHire,
  type PlanTask,
} from '@crewfloor/shared';
import { projectAgents } from './project-scope';

/** #156: the goal a plan runs instead of listing tasks. */
export type GoalPlan = PlanGoal & { title: string };

/** A row of GET /ceo/plans (#51). `created[i]` belongs to `tasks[i]`. */
export type CeoPlan = {
  id: string;
  runId: string | null;
  source: 'ceo' | 'direct';
  projectId: string;
  message: string;
  summary: string;
  tasks: PlanTask[];
  // #158: agents hired on confirm, and what the CEO asks before it plans.
  hires: PlanHire[];
  questions: CeoQuestion[];
  goal: GoalPlan | null;
  batchId: string | null;
  status: 'proposed' | 'confirmed' | 'dismissed' | 'undone' | 'answered' | 'blocked';
  auto: boolean;
  reason: string | null;
  // #136: `skipped` says why an existing task was left as it was.
  created: { taskId: string; runId: string | null; skipped?: string }[] | null;
  createdAt: string;
};

/** Plans grouped by local calendar day, keeping the API's newest-first order. */
export function groupByDay(plans: CeoPlan[]) {
  const days: { day: string; plans: CeoPlan[] }[] = [];
  for (const plan of plans) {
    const day = new Date(plan.createdAt).toLocaleDateString('en-CA');
    const last = days.at(-1);
    if (last?.day === day) last.plans.push(plan);
    else days.push({ day, plans: [plan] });
  }
  return days;
}

export const editTask = (tasks: PlanTask[], index: number, patch: Partial<PlanTask>) =>
  tasks.map((t, i) => (i === index ? { ...t, ...patch } : t));

/** Removes a step; later steps' `after` (#136) drop it and shift to the new positions. */
export const removeTask = (tasks: PlanTask[], index: number) =>
  tasks
    .filter((_, i) => i !== index)
    .map((t) =>
      t.after
        ? { ...t, after: t.after.filter((n) => n !== index).map((n) => (n > index ? n - 1 : n)) }
        : t,
    );

type Agents = Record<string, any>[];
type Hires = { key: string; name: string }[];
const sameText = (a: unknown, b: unknown) =>
  String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/** The agents a plan's task can go to. */
export const planAgents = (agents: Agents, projectId?: string) =>
  projectAgents(agents, projectId).filter((a) => a.role !== 'ceo');

/** What the card's agent picker shows as chosen; '' = nobody has this role, so a person chooses. */
export function chosenTarget(
  task: PlanTask,
  agents: Agents,
  hires: Hires = [],
  projectId?: string,
) {
  const target = task.agentOrRole ?? '';
  const known =
    hires.some((h) => h.key === target) ||
    planAgents(agents, task.projectId ?? projectId).some(
      (a) => a.id === target || sameText(a.role, target),
    );
  return known ? target : '';
}

/** The confirm API refuses an empty plan, a new task without a title and a target nobody is. */
export const canConfirm = (
  tasks: PlanTask[],
  agents: Agents,
  hires: Hires = [],
  projectId?: string,
) =>
  tasks.length > 0 &&
  tasks.every(
    (t) =>
      (!!t.taskId || t.title.trim().length > 0) &&
      (!!t.workflowId || chosenTarget(t, agents, hires, projectId) !== ''),
  );

/** #136: a step that starts an existing task, with the source's key when it has one. */
export const existingLabel = (task: PlanTask) =>
  task.taskId ? `Existing task${task.taskKey ? ` · ${task.taskKey}` : ''}` : null;

/** The card's parallel limit as the API takes it (1 to 10), else null. */
export const parallelLimit = (value: string) =>
  /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 10 ? Number(value) : null;

const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const createLabel = (count: number, hires = 0) =>
  `${hires ? `Hire ${counted(hires, 'agent')} and create` : 'Create'} ${counted(count, 'task')}`;

export const templateLabel = (hire: PlanHire) =>
  agentTemplates[hire.template]?.label ?? hire.template;

/** Who a task goes to: an agent's name (by id), else the role, else a workflow. */
export function assignee(
  task: PlanTask,
  agents: Record<string, any>[],
  hires: { key: string; name: string }[] = [],
) {
  if (task.workflowId) return 'a workflow';
  const hire = hires.find((h) => h.key === task.agentOrRole);
  if (hire) return `${hire.name} (new)`;
  return agents.find((a) => a.id === task.agentOrRole)?.name ?? `role ${task.agentOrRole}`;
}

/** Titles of the plan's tasks that Undo left because their run had already started. */
export const startedTitles = (plan: CeoPlan, started: string[]) =>
  (plan.created ?? []).flatMap((c, i) =>
    started.includes(c.taskId) ? [plan.tasks[i]?.title ?? c.taskId] : [],
  );

const planned = (plans: CeoPlan[], runId: string) => plans.some((p) => p.runId === runId);

/** After Send: the CEO run still works on a plan, finished without one, or the plan is there. */
export function ceoStatus(
  pendingRunId: string | null,
  plans: CeoPlan[],
  runs: { id: string; status: string; input?: { ceoGoalId?: string } | null }[],
) {
  // #158: a new project's run starts by itself, so no Send is waiting for it.
  if (runs.some((r) => r.input?.ceoGoalId && !terminal(r.status) && !planned(plans, r.id)))
    return 'thinking';
  if (!pendingRunId || planned(plans, pendingRunId)) return null;
  const run = runs.find((r) => r.id === pendingRunId);
  return run && terminal(run.status) ? 'no-plan' : 'thinking';
}
