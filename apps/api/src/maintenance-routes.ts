import { Router } from 'express';
import { z } from 'zod';
import { eq, inArray } from 'drizzle-orm';
import { backupFileSchema, type BackupEntry } from '@crewfloor/shared';
import { db } from './db.js';
import { config } from './config.js';
import * as s from './schema.js';
import { runnerOnline } from './service.js';

/** Backup and restore run on the host runner; the API only validates and queues the command. */
export const maintenanceRoutes = Router();

async function runnerHeartbeat() {
  const [row] = await db.select().from(s.settings).where(eq(s.settings.key, 'runner'));
  return row?.value as { lastSeen?: string; backups?: BackupEntry[] } | undefined;
}
const offline =
  'The host runner is offline; start it with crewfloor start (in a clone: pnpm start:local)';

// Hosted, the default runner's host is not where the database lives: backup would dump the wrong
// one and restore would overwrite that machine's own install (#69).
maintenanceRoutes.post(['/settings/backup', '/settings/restore'], (_req, res, next) => {
  if (!config.hosted) return next();
  res.status(409).json({ error: "Use your database provider's backups (see DEPLOYMENT.md)" });
});

maintenanceRoutes.post('/settings/backup', async (_req, res) => {
  if (!runnerOnline(await runnerHeartbeat())) return res.status(409).json({ error: offline });
  await db.insert(s.commands).values({ type: 'backup', payload: {} });
  res.status(202).json({ ok: true });
});

maintenanceRoutes.post('/settings/restore', async (req, res) => {
  const { file } = z
    .object({ file: backupFileSchema, confirm: z.literal('RESTORE') })
    .parse(req.body);
  const [unfinished] = await db
    .select({ id: s.runs.id })
    .from(s.runs)
    .where(inArray(s.runs.status, ['queued', 'dispatching', 'running', 'waiting_approval']))
    .limit(1);
  if (unfinished)
    return res.status(409).json({ error: 'Finish or cancel unfinished runs before restoring' });
  const runner = await runnerHeartbeat();
  if (!runnerOnline(runner)) return res.status(409).json({ error: offline });
  if (!runner?.backups?.some((x) => x.file === file))
    return res.status(409).json({ error: 'The runner does not report this backup file' });
  await db.insert(s.commands).values({ type: 'restore', payload: { file } });
  res.status(202).json({ ok: true });
});
