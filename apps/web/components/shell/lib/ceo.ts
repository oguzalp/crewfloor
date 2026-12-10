import { terminal, type PlanTask } from '@crewfloor/shared';

/** A row of GET /ceo/plans (#51). `created[i]` belongs to `tasks[i]`. */
export type CeoPlan = {
  id: string;
  runId: string | null;
  source: 'ceo' | 'direct';
  projectId: string;
  message: string;
  summary: string;
  tasks: PlanTask[];
  status: 'proposed' | 'confirmed' | 'dismissed' | 'undone';
  auto: boolean;
  reason: string | null;
  created: { taskId: string; runId: string | null }[] | null;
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

export const removeTask = (tasks: PlanTask[], index: number) => tasks.filter((_, i) => i !== index);

/** The confirm API refuses an empty plan or a task without a title. */
export const canConfirm = (tasks: PlanTask[]) =>
  tasks.length > 0 && tasks.every((t) => t.title.trim().length > 0);

export const createLabel = (count: number) => `Create ${count} task${count === 1 ? '' : 's'}`;

/** Who a task goes to: an agent's name (by id), else the role, else a workflow. */
export function assignee(task: PlanTask, agents: Record<string, any>[]) {
  if (task.workflowId) return 'a workflow';
  return agents.find((a) => a.id === task.agentOrRole)?.name ?? `role ${task.agentOrRole}`;
}

/** Titles of the plan's tasks that Undo left because their run had already started. */
export const startedTitles = (plan: CeoPlan, started: string[]) =>
  (plan.created ?? []).flatMap((c, i) =>
    started.includes(c.taskId) ? [plan.tasks[i]?.title ?? c.taskId] : [],
  );

/** After Send: the CEO run still works on a plan, finished without one, or the plan is there. */
export function ceoStatus(
  pendingRunId: string | null,
  plans: CeoPlan[],
  runs: { id: string; status: string }[],
) {
  if (!pendingRunId || plans.some((p) => p.runId === pendingRunId)) return null;
  const run = runs.find((r) => r.id === pendingRunId);
  return run && terminal(run.status) ? 'no-plan' : 'thinking';
}
