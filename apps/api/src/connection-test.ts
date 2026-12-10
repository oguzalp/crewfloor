import { Router } from 'express';
import { z } from 'zod';
import { and, asc, eq } from 'drizzle-orm';
import {
  connectionTestCommandSchema,
  connectionTestResultSchema,
  jiraSourceConfigSchema,
  redact,
} from '@crewfloor/shared';
import { db, sql } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';

/** Test connection (#219): the runner, which alone can read the key, asks the provider who it is. */
export const connectionTestRoutes = Router();
const id = (raw: string) => z.guid().parse(raw);

// The key is named or sealed in the command, never resolved here.
connectionTestRoutes.post('/connections/:id/test', async (req, res) => {
  const connectionId = id(req.params.id);
  const [c] = await db.select().from(s.connections).where(eq(s.connections.id, connectionId));
  if (!c) throw new NotFoundError('Connection not found');
  if (c.kind.endsWith('_local_login')) throw new Error('Local sign-in connections have no key');
  const [jira] =
    c.kind === 'jira_token'
      ? await db
          .select({ config: s.taskSources.config })
          .from(s.taskSources)
          .where(and(eq(s.taskSources.connectionId, connectionId), eq(s.taskSources.kind, 'jira')))
          .orderBy(asc(s.taskSources.name))
          .limit(1)
      : [];
  const payload = connectionTestCommandSchema.parse({
    connectionId,
    name: c.name,
    kind: c.kind,
    credentialRef: c.credentialRef,
    sealed: c.sealedSecret,
    keyId: c.keyId,
    baseUrl: c.baseUrl,
    jira: jira ? jiraSourceConfigSchema.parse(jira.config) : null,
  });
  // The partial unique index (migration 0038) keeps one pending test per connection.
  await db.insert(s.commands).values({ type: 'connection.test', payload }).onConflictDoNothing();
  res.status(202).json({ ok: true });
});

// Applied only while the connection still holds what the command tested: a late result for an
// edited connection is dropped. A deleted connection or command makes this a no-op.
connectionTestRoutes.post('/runner/connections/:id/test', async (req, res) => {
  const connectionId = id(req.params.id);
  const result = connectionTestResultSchema.parse(req.body);
  const label = result.accountLabel === null ? null : redact(result.accountLabel).slice(0, 300);
  const error =
    result.error === null ? null : redact(result.error).replace(/\s+/g, ' ').slice(0, 1000);
  await sql`UPDATE connections c
    SET account_label=${error === null ? label : null}, last_error=${error}, checked_at=now()
    FROM commands m
    WHERE c.id=${connectionId} AND m.id=${result.commandId} AND m.type='connection.test'
      AND m.payload->>'connectionId' = c.id::text
      AND m.payload->>'kind' = c.kind
      AND m.payload->>'credentialRef' IS NOT DISTINCT FROM c.credential_ref
      AND decode(m.payload->>'sealed','base64') IS NOT DISTINCT FROM c.sealed_secret
      AND m.payload->>'baseUrl' IS NOT DISTINCT FROM c.base_url`;
  res.json({ ok: true });
});
