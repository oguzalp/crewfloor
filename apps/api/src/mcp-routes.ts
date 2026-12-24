import { Router } from 'express';
import { z } from 'zod';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  mcpAccessSchema,
  mcpServerFieldsSchema,
  mcpServerSchema,
  patchSchema,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { config } from './config.js';
import { revokeRemoved } from './mcp-apps.js';

export const mcpRoutes = Router();
export const id = (raw: string) => z.guid().parse(raw);

// Loopback names and addresses, the Docker host alias and the "any address" forms.
const LOCAL_HOST =
  /^(localhost|.+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\]|\[::ffff:7f[0-9a-f]{2}:[0-9a-f]+\]|host\.docker\.internal)$/i;

/**
 * Crewfloor's own runs keep the platform server: a registry entry pointing at this API's `/mcp`
 * would hand them a personal token's wider power (#177). Express matches paths without case or a
 * trailing slash, so neither gets around the check.
 */
export function assertNotOwnMcp(url: string | null, port = config.port) {
  if (!url) return;
  const { hostname, port: urlPort, protocol, pathname } = new URL(url);
  const effectivePort = Number(urlPort || (protocol === 'https:' ? 443 : 80));
  if (
    LOCAL_HOST.test(hostname) &&
    effectivePort === port &&
    pathname.replace(/\/+$/, '').toLowerCase() === '/mcp'
  )
    throw new Error("Crewfloor's own /mcp endpoint cannot be an MCP server for its agents");
}

/** A server as people see it: an app's ciphertext stays out, only its key ids tell its state. */
export function serverView({
  clientSecret: _client,
  sealedSecret: _sealed,
  oauthGrant: _grant,
  oauthScopes: _scopes,
  ...row
}: typeof s.mcpServers.$inferSelect) {
  return row;
}

/** Registry servers, each with the active agents and departments granted to it. */
export async function listMcpServers() {
  const [servers, agentGrants, departmentGrants] = await Promise.all([
    db.select().from(s.mcpServers).orderBy(asc(s.mcpServers.name)),
    db
      .select({
        serverId: s.agentMcpGrants.serverId,
        agentId: s.agents.id,
        name: s.agents.name,
        tools: s.agentMcpGrants.tools,
      })
      .from(s.agentMcpGrants)
      .innerJoin(s.agents, eq(s.agents.id, s.agentMcpGrants.agentId))
      .where(isNull(s.agents.archivedAt))
      .orderBy(asc(s.agents.name)),
    db
      .select({
        serverId: s.departmentMcpGrants.serverId,
        departmentId: s.departments.id,
        name: s.departments.name,
        tools: s.departmentMcpGrants.tools,
      })
      .from(s.departmentMcpGrants)
      .innerJoin(s.departments, eq(s.departments.id, s.departmentMcpGrants.departmentId))
      .orderBy(asc(s.departments.sort)),
  ]);
  const of = <T extends { serverId: string }>(rows: T[], serverId: string) =>
    rows.filter((x) => x.serverId === serverId).map(({ serverId: _, ...rest }) => rest);
  return servers.map((server) => ({
    ...serverView(server),
    access: { agents: of(agentGrants, server.id), departments: of(departmentGrants, server.id) },
  }));
}

export async function getServer(tx: Tx | typeof db, serverId: string) {
  const [row] = await tx.select().from(s.mcpServers).where(eq(s.mcpServers.id, serverId));
  if (!row) throw new NotFoundError('MCP server not found');
  return row;
}

mcpRoutes.get('/mcp-servers', async (_req, res) => {
  res.json(await listMcpServers());
});
mcpRoutes.post('/mcp-servers', async (req, res) => {
  const input = mcpServerSchema.parse(req.body);
  assertNotOwnMcp(input.url);
  const [row] = await db.insert(s.mcpServers).values(input).returning();
  res.status(201).json(serverView(row));
});
// Merge then full parse: a migrated placeholder must be completed (and renamed if needed) on edit.
mcpRoutes.patch('/mcp-servers/:id', async (req, res) => {
  const serverId = id(req.params.id);
  const current = await getServer(db, serverId);
  const patch = patchSchema(mcpServerFieldsSchema).parse(req.body);
  // #174: an app's address and sign-in belong together.
  if (current.app && Object.keys(patch).some((key) => key !== 'name' && key !== 'enabled'))
    throw new Error('Only the name of an app can be changed');
  const next = mcpServerSchema.parse({ ...current, ...patch });
  assertNotOwnMcp(next.url);
  const [row] = await db
    .update(s.mcpServers)
    .set({ ...next, updatedAt: sql`now()` }) // same clock as the column default (#267)
    .where(eq(s.mcpServers.id, serverId))
    .returning();
  res.json(serverView(row));
});
// Refused while an active agent or a department holds a grant, as for connections; retired
// agents are read-only, so their grants go with the server.
mcpRoutes.delete('/mcp-servers/:id', async (req, res) => {
  const serverId = id(req.params.id);
  await db.transaction(async (tx) => {
    const agents = await tx
      .select({ name: s.agents.name })
      .from(s.agentMcpGrants)
      .innerJoin(s.agents, eq(s.agents.id, s.agentMcpGrants.agentId))
      .where(and(eq(s.agentMcpGrants.serverId, serverId), isNull(s.agents.archivedAt)));
    const departments = await tx
      .select({ name: s.departments.name })
      .from(s.departmentMcpGrants)
      .innerJoin(s.departments, eq(s.departments.id, s.departmentMcpGrants.departmentId))
      .where(eq(s.departmentMcpGrants.serverId, serverId));
    const users = [...agents, ...departments].map((x) => x.name);
    if (users.length) throw new Error(`Used by ${users.join(', ')}. Remove their access first.`);
    const archived = tx
      .select({ id: s.agents.id })
      .from(s.agents)
      .where(isNotNull(s.agents.archivedAt));
    await tx
      .delete(s.agentMcpGrants)
      .where(
        and(eq(s.agentMcpGrants.serverId, serverId), inArray(s.agentMcpGrants.agentId, archived)),
      );
    const [row] = await tx.delete(s.mcpServers).where(eq(s.mcpServers.id, serverId)).returning();
    if (!row) throw new NotFoundError('MCP server not found');
    await revokeRemoved(tx, row);
  });
  res.json({ ok: true });
});
// Replaces the grants of active agents and of departments; retired agents' grants are kept.
mcpRoutes.put('/mcp-servers/:id/access', async (req, res) => {
  const serverId = id(req.params.id);
  const access = mcpAccessSchema.parse(req.body);
  await db.transaction(async (tx) => {
    await getServer(tx, serverId);
    const agentIds = access.agents.map((x) => x.agentId);
    const agents = agentIds.length
      ? await tx
          .select({ archivedAt: s.agents.archivedAt })
          .from(s.agents)
          .where(inArray(s.agents.id, agentIds))
      : [];
    if (agents.length !== agentIds.length) throw new Error('One or more agents are missing');
    if (agents.some((x) => x.archivedAt)) throw new Error('Retired agents cannot get access');
    const departmentIds = access.departments.map((x) => x.departmentId);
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
      .delete(s.agentMcpGrants)
      .where(
        and(eq(s.agentMcpGrants.serverId, serverId), inArray(s.agentMcpGrants.agentId, active)),
      );
    await tx.delete(s.departmentMcpGrants).where(eq(s.departmentMcpGrants.serverId, serverId));
    if (access.agents.length)
      await tx.insert(s.agentMcpGrants).values(access.agents.map((x) => ({ ...x, serverId })));
    if (access.departments.length)
      await tx
        .insert(s.departmentMcpGrants)
        .values(access.departments.map((x) => ({ ...x, serverId })));
  });
  res.json((await listMcpServers()).find((x) => x.id === serverId));
});
