import { Router } from 'express';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import {
  mcpCatalogSchema,
  mcpHealthResultSchema,
  mcpServerSchema,
  redact,
} from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { assertNotOwnMcp, getServer, id } from './mcp-routes.js';

/** Host-side MCP work: discovery and import, health checks, and the runner's reports. */
export const mcpHostRoutes = Router();

/** Every host variable a server refers to, so the runner heartbeat can report which are set. */
export async function mcpHostRefs() {
  const rows = await db
    .select({
      env: s.mcpServers.envRefs,
      headers: s.mcpServers.headerRefs,
      bearer: s.mcpServers.bearerTokenRef,
    })
    .from(s.mcpServers);
  return rows.flatMap((x) => [
    ...Object.values(x.env),
    ...Object.values(x.headers),
    ...(x.bearer ? [x.bearer] : []),
  ]);
}

mcpHostRoutes.post('/mcp-servers/discover', async (_req, res) => {
  await db.insert(s.commands).values({ type: 'discover-mcp', payload: {} });
  res.status(202).json({ ok: true });
});
// The editable copy comes from the last catalog the runner posted, so only refs are ever copied.
mcpHostRoutes.post('/mcp-servers/import', async (req, res) => {
  const key = z.string().min(1).max(3000).parse(req.body.key);
  const [setting] = await db.select().from(s.settings).where(eq(s.settings.key, 'mcpCatalog'));
  const entry = mcpCatalogSchema.safeParse(setting?.value).data?.servers.find((x) => x.key === key);
  if (!entry) throw new NotFoundError('Discover the server before importing it');
  assertNotOwnMcp(entry.server.url ?? null);
  try {
    const [row] = await db
      .insert(s.mcpServers)
      .values({ ...entry.server, source: entry.source })
      .returning();
    res.status(201).json(row);
  } catch (e: any) {
    if ((e.cause?.code ?? e.code) !== '23505') throw e;
    res.status(409).json({ error: 'A server with this name exists' });
  }
});
mcpHostRoutes.post('/mcp-servers/:id/check', async (req, res) => {
  const serverId = id(req.params.id);
  // A migrated placeholder has nothing to run: the parse names what is missing.
  const server = mcpServerSchema.parse(await getServer(db, serverId));
  await db.insert(s.commands).values({ type: 'check-mcp', payload: { id: serverId, server } });
  res.status(202).json({ ok: true });
});
mcpHostRoutes.post('/runner/mcp-catalog', async (req, res) => {
  const value = mcpCatalogSchema.parse(req.body);
  await db
    .insert(s.settings)
    .values({ key: 'mcpCatalog', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true });
});
// A deleted server makes this a no-op: the check finished after the user removed it.
mcpHostRoutes.post('/runner/mcp-servers/:id/health', async (req, res) => {
  const serverId = id(req.params.id);
  const result = mcpHealthResultSchema.parse(req.body);
  const now = new Date();
  await db
    .update(s.mcpServers)
    .set(
      result.health === 'ok'
        ? {
            health: 'ok',
            tools: result.tools ?? [],
            checkedAt: now,
            lastError: null,
            lastErrorAt: null,
          }
        : {
            health: 'error',
            checkedAt: now,
            lastError: redact(result.error ?? 'Health check failed').slice(0, 1000),
            lastErrorAt: now,
          },
    )
    .where(eq(s.mcpServers.id, serverId));
  res.json({ ok: true });
});
