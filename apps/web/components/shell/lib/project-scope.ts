import { worksIn } from '@crewfloor/shared';
import type { Snapshot } from './snapshot';

type Row = Record<string, any>;

/** The project the top bar shows, when it is still an active one; null means "All projects". */
export const headerProject = (projects: Row[], selected: string | null) =>
  projects.find((p) => p.id === selected)?.id ?? null;

export type ProjectChoice = {
  /** The project to use; '' until one is chosen. */
  id: string;
  /** Already decided (by the top bar or by what the form is about), so the form only names it. */
  known: boolean;
};

/**
 * The project a form works in: `fixed` (such as a goal's own project), else the top bar's, else
 * what was picked in the form. With "All projects" and several projects it starts empty: work
 * must not land in a project nobody chose.
 */
export function projectChoice(
  projects: Row[],
  selected: string | null,
  picked: string,
  fixed?: string | null,
): ProjectChoice {
  const known = fixed || headerProject(projects, selected);
  if (known) return { id: known, known: true };
  return { id: picked || (projects.length === 1 ? projects[0].id : ''), known: false };
}

/** Whether a row belongs on a page that shows `project`; one without a project always does. */
export const inProject = (project: string | null, own: string | null | undefined) =>
  !project || !own || own === project;

/** The goals of the project, and the tasks outside other projects' goals: a task itself has no project. */
export function tasksInProject(
  { goals, tasks }: Pick<Snapshot, 'goals' | 'tasks'>,
  project: string | null,
) {
  const other = new Set(goals.filter((g) => !inProject(project, g.projectId)).map((g) => g.id));
  return {
    goals: goals.filter((g) => !other.has(g.id)),
    tasks: tasks.filter((t) => !other.has(t.goalId)),
  };
}

/** A task runs in its goal's project, while that project is active. */
export function goalProjectOfTask(
  { goals, tasks, projects }: Pick<Snapshot, 'goals' | 'tasks' | 'projects'>,
  taskId: string | undefined,
) {
  const goalId = tasks.find((t) => t.id === taskId)?.goalId;
  return headerProject(projects, goals.find((g) => g.id === goalId)?.projectId ?? null);
}
/** The form's project; throws, so the dialog says what is missing, while none is chosen. */
export function projectFromForm(form: FormData) {
  const id = form.get('projectId');
  if (!id) throw new Error('Choose a project');
  return String(id);
}

/** The active agents a picker offers in a project; `keep` stays although it works elsewhere. */
export const projectAgents = (
  agents: Record<string, any>[],
  projectId: string | null | undefined,
  keep: string[] = [],
) => agents.filter((a) => !a.archivedAt && (worksIn(a, projectId) || keep.includes(a.id)));

/** The agents a workflow's steps already name: the editor keeps showing them. */
export const stepAgents = (
  steps: { targetKind: string; target: string; branches?: { target: string }[] | null }[],
) => steps.flatMap((x) => [x.target, ...(x.branches ?? []).map((b) => b.target)]);
