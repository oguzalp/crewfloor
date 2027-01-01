import { and, eq, isNotNull } from 'drizzle-orm';
import {
  githubSourceConfigSchema,
  mergeProblem,
  projectFilesReportSchema,
} from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';

type Workflow = { projectId: string; steps: { targetKind: string }[] };

/**
 * #276: why a workflow's step that opens (#279) or merges the pull request cannot work, known
 * before anyone starts it: no remote, or no token for its code host. Null without such a step, or while the runner has not looked yet.
 */
export async function mergeProblems() {
  const [[row], projects, sources] = await Promise.all([
    db.select().from(s.settings).where(eq(s.settings.key, 'projectFiles')),
    db
      .select({ id: s.projects.id, kind: s.connections.kind, baseUrl: s.connections.baseUrl })
      .from(s.projects)
      .innerJoin(s.connections, eq(s.connections.id, s.projects.codeHostConnectionId)),
    db
      .select({ config: s.taskSources.config })
      .from(s.taskSources)
      .where(and(eq(s.taskSources.kind, 'github'), isNotNull(s.taskSources.connectionId))),
  ]);
  const remotes = projectFilesReportSchema.safeParse(row?.value).data?.remotes ?? [];
  const repos = sources.flatMap(({ config }) => {
    const source = githubSourceConfigSchema.safeParse(config).data;
    return source ? [`${source.owner}/${source.repo}`.toLowerCase()] : [];
  });
  return (w: Workflow) =>
    w.steps.some((x) => x.targetKind === 'merge_gate' || x.targetKind === 'open_pr')
      ? mergeProblem(
          remotes.find((x) => x.projectId === w.projectId),
          projects.find((x) => x.id === w.projectId) ?? null,
          repos,
          w.steps.some((x) => x.targetKind === 'open_pr') ? 'open' : 'merge',
        )
      : null;
}
