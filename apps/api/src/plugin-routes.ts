import { Router } from 'express';
import { and, asc, eq, inArray, isNull, notInArray, sql as dsql } from 'drizzle-orm';
import {
  isHeavyPlugin,
  pluginAccessSchema,
  pluginReportSchema,
  pluginSettingsSchema,
  redact,
  type HostPlugin,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { id } from './mcp-routes.js';

/** Claude Code plugins on the runner host: the runner's reports, settings and grants (#144). */
export const pluginRoutes = Router();

/** Every reported plugin with the active agents and the departments granted to it. */
export async function listHostPlugins() {
  const [plugins, agentGrants, departmentGrants] = await Promise.all([
    db
      .select()
      .from(s.hostPlugins)
      .orderBy(asc(s.hostPlugins.name), asc(s.hostPlugins.marketplace)),
    db
      .select({ pluginId: s.agentPlugins.pluginId, agentId: s.agents.id, name: s.agents.name })
      .from(s.agentPlugins)
      .innerJoin(s.agents, eq(s.agents.id, s.agentPlugins.agentId))
      .where(isNull(s.agents.archivedAt))
      .orderBy(asc(s.agents.name)),
    db
      .select({
        pluginId: s.departmentPlugins.pluginId,
        departmentId: s.departments.id,
        name: s.departments.name,
      })
      .from(s.departmentPlugins)
      .innerJoin(s.departments, eq(s.departments.id, s.departmentPlugins.departmentId))
      .orderBy(asc(s.departments.sort)),
  ]);
  const of = <T extends { pluginId: string }>(rows: T[], pluginId: string) =>
    rows.filter((x) => x.pluginId === pluginId).map(({ pluginId: _, ...rest }) => rest);
  return plugins.map((plugin) => ({
    ...plugin,
    access: { agents: of(agentGrants, plugin.id), departments: of(departmentGrants, plugin.id) },
  }));
}

async function getPlugin(tx: Tx | typeof db, pluginId: string) {
  const [row] = await tx.select().from(s.hostPlugins).where(eq(s.hostPlugins.id, pluginId));
  if (!row) throw new NotFoundError('Plugin not found');
  return row;
}

/**
 * The runner's latest scan replaces the installed set: listed plugins are upserted, the rest
 * marked not installed (grants kept). An unreadable registry only records its errors.
 */
pluginRoutes.post('/runner/plugins', async (req, res) => {
  const report = pluginReportSchema.parse(req.body);
  const at = new Date();
  const status = {
    at: at.toISOString(),
    readable: report.plugins !== null,
    errors: report.errors.map((e) => redact(e)),
  };
  await db.transaction(async (tx) => {
    if (report.plugins) await replaceInstalled(tx, report.plugins, at);
    await tx
      .insert(s.settings)
      .values({ key: 'pluginDiscovery', value: status })
      .onConflictDoUpdate({ target: s.settings.key, set: { value: status } });
  });
  res.json({ ok: true });
});

async function replaceInstalled(tx: Tx, plugins: HostPlugin[], at: Date) {
  const seen: string[] = [];
  for (const p of plugins) {
    const values = { ...p, heavy: isHeavyPlugin(p.contents), installed: true, seenAt: at };
    const [row] = await tx
      .insert(s.hostPlugins)
      .values(values)
      .onConflictDoUpdate({ target: [s.hostPlugins.name, s.hostPlugins.marketplace], set: values })
      .returning({ id: s.hostPlugins.id });
    seen.push(row.id);
  }
  await tx
    .update(s.hostPlugins)
    .set({ installed: false })
    .where(seen.length ? notInArray(s.hostPlugins.id, seen) : dsql`true`);
}

pluginRoutes.post('/host-plugins/discover', async (_req, res) => {
  await db.insert(s.commands).values({ type: 'discover-plugins', payload: {} });
  res.status(202).json({ ok: true });
});
pluginRoutes.patch('/host-plugins/:id', async (req, res) => {
  const pluginId = id(req.params.id);
  const patch = pluginSettingsSchema.parse(req.body);
  await getPlugin(db, pluginId);
  if (Object.keys(patch).length)
    await db.update(s.hostPlugins).set(patch).where(eq(s.hostPlugins.id, pluginId));
  res.json((await listHostPlugins()).find((x) => x.id === pluginId));
});
// Replaces the grants of active agents and of departments; retired agents' grants are kept.
pluginRoutes.put('/host-plugins/:id/access', async (req, res) => {
  const pluginId = id(req.params.id);
  const { agentIds, departmentIds } = pluginAccessSchema.parse(req.body);
  await db.transaction(async (tx) => {
    await getPlugin(tx, pluginId);
    const agents = agentIds.length
      ? await tx
          .select({ archivedAt: s.agents.archivedAt })
          .from(s.agents)
          .where(inArray(s.agents.id, agentIds))
      : [];
    if (agents.length !== agentIds.length) throw new Error('One or more agents are missing');
    if (agents.some((x) => x.archivedAt)) throw new Error('Retired agents cannot get access');
    const departments = departmentIds.length
      ? await tx
          .select({ id: s.departments.id })
          .from(s.departments)
          .where(inArray(s.departments.id, departmentIds))
      : [];
    if (departments.length !== departmentIds.length)
      throw new Error('One or more departments are missing');
    const active = tx.select({ id: s.agents.id }).from(s.agents).where(isNull(s.agents.archivedAt));
    await tx
      .delete(s.agentPlugins)
      .where(and(eq(s.agentPlugins.pluginId, pluginId), inArray(s.agentPlugins.agentId, active)));
    await tx.delete(s.departmentPlugins).where(eq(s.departmentPlugins.pluginId, pluginId));
    if (agentIds.length)
      await tx.insert(s.agentPlugins).values(agentIds.map((agentId) => ({ agentId, pluginId })));
    if (departmentIds.length)
      await tx
        .insert(s.departmentPlugins)
        .values(departmentIds.map((departmentId) => ({ departmentId, pluginId })));
  });
  res.json((await listHostPlugins()).find((x) => x.id === pluginId));
});
