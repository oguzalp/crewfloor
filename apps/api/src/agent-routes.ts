import { Router } from 'express';
import { z } from 'zod';
import { and, asc, eq, isNotNull, isNull, sql as dsql } from 'drizzle-orm';
import {
  connectionFieldsSchema,
  connectionSchema,
  departmentSchema,
  patchSchema,
} from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';
import {
  archiveAgent,
  createAgent,
  getAgent,
  listAgents,
  NotFoundError,
  restoreAgent,
  updateAgent,
} from './agents.js';
import { hireAgents, saveTemplate } from './agent-templates.js';
import { deleteDepartment } from './departments.js';

export const agentRoutes = Router();
const id = (raw: string) => z.guid().parse(raw);

agentRoutes.get('/agents', async (_req, res) => {
  res.json(await listAgents());
});
agentRoutes.post('/agents', async (req, res) => {
  res.status(201).json(await createAgent(req.body));
});
agentRoutes.post('/agents/hire', async (req, res) => {
  res.status(201).json(await hireAgents(req.body));
});
agentRoutes.post('/agent-templates', async (req, res) => {
  res.status(201).json(await saveTemplate(req.body));
});
agentRoutes.get('/agents/:id', async (req, res) => {
  res.json(await getAgent(id(req.params.id)));
});
agentRoutes.patch('/agents/:id', async (req, res) => {
  res.json(await updateAgent(id(req.params.id), req.body));
});
agentRoutes.delete('/agents/:id', async (req, res) => {
  res.json(await archiveAgent(id(req.params.id)));
});
agentRoutes.post('/agents/:id/restore', async (req, res) => {
  res.json(await restoreAgent(id(req.params.id)));
});

agentRoutes.get('/departments', async (_req, res) => {
  res.json(await db.select().from(s.departments).orderBy(asc(s.departments.sort)));
});
agentRoutes.post('/departments', async (req, res) => {
  const [row] = await db.insert(s.departments).values(departmentSchema.parse(req.body)).returning();
  res.status(201).json(row);
});
agentRoutes.patch('/departments/:id', async (req, res) => {
  const [row] = await db
    .update(s.departments)
    .set(patchSchema(departmentSchema).parse(req.body))
    .where(eq(s.departments.id, id(req.params.id)))
    .returning();
  if (!row) throw new NotFoundError('Department not found');
  res.json(row);
});
agentRoutes.delete('/departments/:id', async (req, res) => {
  res.json(await deleteDepartment(id(req.params.id)));
});

agentRoutes.get('/connections', async (_req, res) => {
  res.json(await db.select(s.connectionView).from(s.connections).orderBy(asc(s.connections.name)));
});
agentRoutes.post('/connections', async (req, res) => {
  const [row] = await db
    .insert(s.connections)
    .values(connectionSchema.parse(req.body))
    .returning(s.connectionView);
  res.status(201).json(row);
});
agentRoutes.patch('/connections/:id', async (req, res) => {
  const connectionId = id(req.params.id);
  const [current] = await db.select().from(s.connections).where(eq(s.connections.id, connectionId));
  if (!current) throw new NotFoundError('Connection not found');
  // #9: only the name of an OAuth connection can change; new tokens come from reconnecting.
  if (current.credentialSource === 'oauth') {
    const { name } = z.strictObject({ name: connectionFieldsSchema.shape.name }).parse(req.body);
    const [renamed] = await db
      .update(s.connections)
      .set({ name })
      .where(eq(s.connections.id, connectionId))
      .returning(s.connectionView);
    return void res.json(renamed);
  }
  const next = connectionSchema.parse({
    ...current,
    ...patchSchema(connectionFieldsSchema).parse(req.body),
  });
  const [row] = await db
    .update(s.connections)
    // A test result belongs to the old settings: Test again after an edit.
    .set({ ...next, accountLabel: null, checkedAt: null, lastError: null })
    .where(eq(s.connections.id, connectionId))
    .returning(s.connectionView);
  // A waiting test holds the old settings and would swallow the next Test click.
  await db
    .delete(s.commands)
    .where(
      and(
        eq(s.commands.type, 'connection.test'),
        eq(s.commands.status, 'pending'),
        dsql`${s.commands.payload}->>'connectionId' = ${connectionId}`,
      ),
    );
  // #103: a model list belongs to the old key too; the next open loads it again.
  await db.delete(s.modelCatalogs).where(eq(s.modelCatalogs.connectionId, connectionId));
  res.json(row);
});
// Refused while an active agent uses it: clearing it would silently switch that agent to the
// local CLI. Retired agents are read-only, so their reference is cleared instead.
agentRoutes.delete('/connections/:id', async (req, res) => {
  const connectionId = id(req.params.id);
  await db.transaction(async (tx) => {
    const users = await tx
      .select({ name: s.agents.name })
      .from(s.agents)
      .where(and(eq(s.agents.connectionId, connectionId), isNull(s.agents.archivedAt)));
    if (users.length)
      throw new Error(
        `Used by ${users.map((x) => x.name).join(', ')}. Move these agents to another connection first.`,
      );
    const sources = await tx
      .select({ name: s.taskSources.name })
      .from(s.taskSources)
      .where(eq(s.taskSources.connectionId, connectionId));
    if (sources.length)
      throw new Error(
        `Used by task source ${sources.map((x) => x.name).join(', ')}. Move it to another connection first.`,
      );
    await tx
      .update(s.agents)
      .set({ connectionId: null })
      .where(and(eq(s.agents.connectionId, connectionId), isNotNull(s.agents.archivedAt)));
    const [row] = await tx
      .delete(s.connections)
      .where(eq(s.connections.id, connectionId))
      .returning();
    if (!row) throw new NotFoundError('Connection not found');
    // #9: the runner, which alone can read the tokens, ends the authorization at the provider.
    if (row.credentialSource === 'oauth')
      await tx.insert(s.commands).values({
        type: 'oauth.revoke',
        payload: {
          connection: {
            name: row.name,
            credentialRef: null,
            sealed: row.sealedSecret,
            keyId: row.keyId,
            credentialSource: 'oauth',
          },
        },
      });
  });
  res.json({ ok: true });
});
