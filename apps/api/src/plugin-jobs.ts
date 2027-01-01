import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { and, eq, inArray, isNull, lt, sql as dsql } from 'drizzle-orm';
import {
  pluginAnswerSchema,
  pluginCommandSchema,
  pluginJobSchema,
  redact,
  type PluginAnswer,
  type PluginJob,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { id } from './mcp-routes.js';
import { grantAccess, requireAccessTargets, storeReport } from './plugin-routes.js';
import { runnerOnline } from './service.js';

/**
 * Plugin steps of the web app (#4): the runner does them with `claude plugin …`, the page reads the
 * outcome by id. The row stays after the page is closed, so a late answer still counts.
 */
export const pluginJobRoutes = Router();
/** After this the page stops waiting; the runner works for up to two minutes on one step. */
export const pluginJobWait = { ms: 5 * 60_000 };
const keepMs = 24 * 60 * 60_000;

pluginJobRoutes.post('/host-plugins/jobs', async (req, res) => {
  const job = pluginJobSchema.parse(req.body);
  const [health] = await db.select().from(s.settings).where(eq(s.settings.key, 'runner'));
  if (!runnerOnline(health?.value as { lastSeen?: string } | undefined))
    return res.status(503).json({ error: 'The runner is offline' });
  if (job.op === 'install') await requireAccessTargets(db, job.access);
  const jobId = randomUUID();
  await db.transaction(async (tx) => {
    await tx.delete(s.pluginJobs).where(lt(s.pluginJobs.createdAt, new Date(Date.now() - keepMs)));
    await tx.insert(s.pluginJobs).values({ id: jobId, job });
    const payload = pluginCommandSchema.parse(job);
    await tx.insert(s.commands).values({ id: jobId, type: 'plugin.job', payload });
  });
  res.status(202).json({ id: jobId });
});

pluginJobRoutes.get('/host-plugins/jobs/:id', async (req, res) => {
  const [row] = await db
    .select()
    .from(s.pluginJobs)
    .where(eq(s.pluginJobs.id, id(req.params.id)));
  if (!row) throw new NotFoundError('Plugin step not found');
  const late = row.status === 'pending' && Date.now() - row.createdAt.getTime() > pluginJobWait.ms;
  if (late)
    return res.json({
      status: 'failed',
      result: null,
      error:
        'The runner did not answer. It may be an older version: update it, then scan the plugins to see what is installed.',
    });
  res.json({ status: row.status, result: row.result, error: row.error });
});

pluginJobRoutes.post('/runner/plugin-jobs/:id', async (req, res) => {
  const jobId = id(req.params.id);
  const answer = pluginAnswerSchema.parse(req.body);
  await db.transaction(async (tx) => {
    // Locked, so an answer that is sent twice is stored once.
    const [row] = await tx
      .select()
      .from(s.pluginJobs)
      .where(and(eq(s.pluginJobs.id, jobId), eq(s.pluginJobs.status, 'pending')))
      .for('update');
    if (row) await storeAnswer(tx, jobId, row.job, answer);
  });
  res.json({ ok: true });
});

async function storeAnswer(tx: Tx, jobId: string, job: PluginJob, answer: PluginAnswer) {
  const where = eq(s.pluginJobs.id, jobId);
  if ('error' in answer) {
    await tx
      .update(s.pluginJobs)
      .set({ status: 'failed', error: redact(answer.error) })
      .where(where);
    return;
  }
  const { result } = answer;
  if (result.op !== job.op) throw new Error('This answer belongs to another plugin step');
  if ('report' in result) await storeReport(tx, result.report);
  if (job.op === 'install') await startAccess(tx, job);
  await tx.update(s.pluginJobs).set({ status: 'done', result }).where(where);
}

/** A new install is used by exactly the agents chosen with it; grants of an earlier one are gone. */
async function startAccess(tx: Tx, { pluginId, access }: Extract<PluginJob, { op: 'install' }>) {
  const at = pluginId.lastIndexOf('@');
  const [plugin] = await tx
    .update(s.hostPlugins)
    .set({
      enabled: true,
      global: dsql`${access.allAgents}::boolean AND NOT ${s.hostPlugins.heavy}`,
      latestVersion: null,
    })
    .where(
      and(
        eq(s.hostPlugins.name, pluginId.slice(0, at)),
        eq(s.hostPlugins.marketplace, pluginId.slice(at + 1)),
        eq(s.hostPlugins.installed, true),
      ),
    )
    .returning({ id: s.hostPlugins.id });
  if (!plugin) throw new Error('The runner did not report the installed plugin');
  for (const table of [s.agentPlugins, s.departmentPlugins, s.agentDisabledPlugins])
    await tx.delete(table).where(eq(table.pluginId, plugin.id));
  // An agent can be retired, or a department removed, while the runner works.
  const agents = await tx
    .select({ id: s.agents.id })
    .from(s.agents)
    .where(and(inArray(s.agents.id, access.agentIds), isNull(s.agents.archivedAt)));
  const departments = await tx
    .select({ id: s.departments.id })
    .from(s.departments)
    .where(inArray(s.departments.id, access.departmentIds));
  await grantAccess(tx, plugin.id, {
    agentIds: agents.map((x) => x.id),
    departmentIds: departments.map((x) => x.id),
  });
}
