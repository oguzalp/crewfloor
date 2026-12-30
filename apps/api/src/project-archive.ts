import { Router } from 'express';
import { z } from 'zod';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { lockWorkflows } from './workflow-steps.js';

const ACTIVE = ['queued', 'dispatching', 'running', 'waiting_approval'];

/**
 * Archive keeps a project's runs, chats and workflows as history but takes it out of the pickers
 * and refuses new runs. Refused while work is still running there; its workflows and schedules are
 * switched off so nothing starts in it later. Restore does not switch them back on.
 */
export async function setProjectArchived(id: string, archived: boolean) {
  await sql.begin(async (tx) => {
    // The workflows lock keeps a tick from opening an instance here meanwhile; a launch that
    // races the archive is refused by assertProjectActive.
    await lockWorkflows(tx);
    const [project] = await tx`SELECT id FROM projects WHERE id=${id} FOR UPDATE`;
    if (!project) throw new NotFoundError('Project not found');
    if (!archived) {
      await tx`UPDATE projects SET archived_at=NULL WHERE id=${id}`;
      return;
    }
    const [busy] = await tx`SELECT
        (SELECT count(*)::int FROM runs WHERE project_id=${id} AND status IN ${tx(ACTIVE)}) AS runs,
        (SELECT count(*)::int FROM workflow_instances i JOIN workflows w ON w.id=i.workflow_id
          WHERE w.project_id=${id} AND i.status IN ('running','waiting','escalated')) AS instances`;
    if (busy.runs)
      throw new ConflictError(`${busy.runs} run(s) are still active here; stop them first`);
    if (busy.instances)
      throw new ConflictError(
        `${busy.instances} workflow(s) are still open here; cancel them first`,
      );
    await tx`UPDATE workflows SET enabled=false WHERE project_id=${id}`;
    // A schedule names its project in data.launch (#49); older rows had it at the top level.
    await tx`UPDATE schedules SET enabled=false, disabled_reason=${'Its project was archived'} WHERE enabled AND coalesce(data->'launch'->>'projectId', data->>'projectId') = ${id}`;
    await tx`UPDATE projects SET archived_at=coalesce(archived_at, now()) WHERE id=${id}`;
  });
}

/** Only a project nothing refers to can be deleted; one with history is archived instead. */
export async function deleteProject(id: string) {
  await sql.begin(async (tx) => {
    const [project] = await tx`SELECT id, folder_status FROM projects WHERE id=${id} FOR UPDATE`;
    if (!project) throw new NotFoundError('Project not found');
    const [use] = await tx`SELECT
        (SELECT count(*)::int FROM runs WHERE project_id=${id}) +
        (SELECT count(*)::int FROM conversations WHERE project_id=${id}) +
        (SELECT count(*)::int FROM workflows WHERE project_id=${id}) +
        (SELECT count(*)::int FROM batches WHERE project_id=${id}) +
        (SELECT count(*)::int FROM ceo_plans WHERE project_id=${id}) +
        (SELECT count(*)::int FROM schedules WHERE coalesce(data->'launch'->>'projectId', data->>'projectId') = ${id}) +
        (SELECT count(*)::int FROM budgets WHERE scope='project' AND scope_id=${id}) AS n`;
    // Without it the agent's list could end up empty, which means every project.
    const [agent] = await tx`SELECT name FROM agents WHERE ${id}::uuid = ANY(project_ids) LIMIT 1`;
    if (agent)
      throw new ConflictError(`${agent.name} works in this project; take it off the agent first`);
    if (use.n) throw new ConflictError('This project has history; archive it instead');
    // #158: the goal a new project came with goes too when the project never got its folder.
    if (project.folder_status !== 'ready')
      await tx`DELETE FROM goals g WHERE project_id=${id}
        AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.goal_id = g.id)`;
    await tx`DELETE FROM projects WHERE id=${id}`;
  });
}

/** Launch guard: no new run, chat or workflow in an archived project or one without its folder. */
export function assertProjectActive(
  project: { archivedAt: Date | null; folderStatus: string } | undefined,
) {
  if (project?.archivedAt) throw new ConflictError('This project is archived; restore it first');
  if (project?.folderStatus === 'creating')
    throw new ConflictError("This project's folder is still being made; try again in a moment");
  if (project?.folderStatus === 'failed')
    throw new ConflictError(
      "This project's folder could not be made; see Settings → Projects for the reason",
    );
}

export const projectArchiveRoutes = Router();
const uuid = (raw: unknown) => z.guid().parse(raw);

projectArchiveRoutes.post('/projects/:id/archive', async (req, res) => {
  await setProjectArchived(uuid(req.params.id), true);
  res.json({ ok: true });
});
projectArchiveRoutes.post('/projects/:id/unarchive', async (req, res) => {
  await setProjectArchived(uuid(req.params.id), false);
  res.json({ ok: true });
});
projectArchiveRoutes.delete('/projects/:id', async (req, res) => {
  await deleteProject(uuid(req.params.id));
  res.json({ ok: true });
});
