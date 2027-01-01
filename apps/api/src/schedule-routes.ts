import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { TransactionSql } from 'postgres';
import { eq, getTableColumns } from 'drizzle-orm';
import { z } from 'zod';
import {
  nextCron,
  scheduleSchema,
  scheduleWebhookInputSchema,
  WEBHOOK_PROMPT_LIMIT,
  webhookAddressSchema,
  webhookPromptError,
  webhookSecretSchema,
  type ScheduleWebhook,
} from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { db, sql } from './db.js';
import { ConflictError } from './errors.js';
import { expireConfirmations } from './routines.js';
import { standardKey } from './schedule-webhook-auth.js';
import { dropWaiting, setScheduleEnabled } from './schedules.js';
import { seal, tryOpen } from './secret-box.js';
import * as s from './schema.js';

/** Every column but the sealed secret, which no answer holds. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { webhookSecret, ...publicColumns } = getTableColumns(s.schedules);
export const listSchedules = () => db.select(publicColumns).from(s.schedules);

// One form fits all three checks, so a change of the check needs no new secret.
const newSecret = () => `whsec_${randomBytes(32).toString('base64')}`;
function checkSecret(auth: ScheduleWebhook['auth'], secret: string) {
  if (auth === 'standard' && !standardKey(secret))
    throw new Error('A Standard Webhooks secret starts with whsec_ and is base64');
}

export const scheduleRoutes = Router();
scheduleRoutes.post('/schedules', async (req, res) => {
  const { webhook, ...data } = scheduleSchema.parse(req.body);
  const [project] = await db
    .select()
    .from(s.projects)
    .where(eq(s.projects.id, data.launch.projectId));
  if (!project) throw new Error('Project not found');
  if (data.launch.agentId) {
    const [agent] = await db.select().from(s.agents).where(eq(s.agents.id, data.launch.agentId));
    if (!agent || agent.archivedAt) throw new Error('Agent not found');
  }
  const nextAt = {
    cron: () => nextCron(data.cron, data.timezone),
    once: () => new Date(data.at!),
    webhook: () => null,
  }[data.kind]();
  const result = await sql.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO schedules(name,enabled,data,agent_id,confirm,next_at,switched_on_by)
      VALUES(${data.name},${data.enabled},${tx.json(data as never)},${data.launch.agentId ?? null},${data.confirm},${nextAt},
        ${data.enabled ? (req.user?.id ?? null) : null})
      RETURNING id`;
    // Without CREWFLOOR_SECRET_KEY this is a 409, and the schedule is not made either.
    return { id: row.id, ...(webhook ? await saveWebhook(tx, row.id, webhook) : {}) };
  });
  const [row] = await db
    .select(publicColumns)
    .from(s.schedules)
    .where(eq(s.schedules.id, result.id));
  res.status(201).json({ ...row, ...result });
});
scheduleRoutes.patch('/schedules/:id', async (req, res) => {
  await setScheduleEnabled(
    z.guid().parse(req.params.id),
    z.boolean().parse(req.body.enabled),
    req.user?.id,
  );
  res.json({ ok: true });
});
scheduleRoutes.delete('/schedules/:id', async (req, res) => {
  const id = z.guid().parse(req.params.id);
  await sql.begin(async (tx) => {
    await expireConfirmations(tx, id);
    await tx`DELETE FROM schedules WHERE id=${id}`;
  });
  res.json({ ok: true });
});

type Locked = {
  data: { kind?: string; launch?: { agentId?: string; prompt?: string } };
  webhook: ScheduleWebhook | null;
  webhook_secret: Buffer | null;
};
async function lockSchedule(tx: TransactionSql, id: string) {
  const [row] = await tx<
    Locked[]
  >`SELECT data, webhook, webhook_secret FROM schedules WHERE id=${id} FOR UPDATE`;
  if (!row) throw new NotFoundError('Schedule not found');
  return row;
}
const storeSecret = (tx: TransactionSql, id: string, secret: string) =>
  tx`UPDATE schedules SET webhook_secret=${seal(secret, id)}, webhook_refused=NULL, webhook_refused_at=NULL WHERE id=${id}`;

/** Saves the settings. A secret made here is in the answer, this once. */
async function saveWebhook(tx: TransactionSql, id: string, raw: unknown) {
  const { secret: given, ...webhook } = scheduleWebhookInputSchema.parse(raw);
  const row = await lockSchedule(tx, id);
  if (row.data.kind === 'once')
    throw new ConflictError('A one-time schedule cannot have a webhook address');
  if (!row.data.launch?.agentId)
    throw new ConflictError('A schedule with a webhook address needs an agent');
  if ((row.data.launch.prompt?.length ?? 0) > WEBHOOK_PROMPT_LIMIT)
    throw new ConflictError(webhookPromptError);
  const stored = tryOpen(row.webhook_secret, id);
  const secret = given ?? stored ?? newSecret();
  checkSecret(webhook.auth, secret);
  await tx`UPDATE schedules SET webhook=${tx.json(webhook)} WHERE id=${id}`;
  if (secret !== stored) await storeSecret(tx, id, secret);
  return !given && !stored ? { secret } : {};
}
scheduleRoutes.put('/schedules/:id/webhook', async (req, res) => {
  const id = z.guid().parse(req.params.id);
  res.json(await sql.begin((tx) => saveWebhook(tx, id, req.body)));
});
scheduleRoutes.post('/schedules/:id/webhook/secret', async (req, res) => {
  const id = z.guid().parse(req.params.id);
  const { secret: given } = webhookSecretSchema.parse(req.body ?? {});
  const secret = given ?? newSecret();
  await sql.begin(async (tx) => {
    const { webhook } = await lockSchedule(tx, id);
    if (!webhook) throw new ConflictError('This schedule has no webhook address');
    checkSecret(webhook.auth, secret);
    await storeSecret(tx, id, secret);
  });
  res.json(given ? {} : { secret });
});
scheduleRoutes.delete('/schedules/:id/webhook', async (req, res) => {
  const id = z.guid().parse(req.params.id);
  await sql.begin(async (tx) => {
    const { data } = await lockSchedule(tx, id);
    if (data.kind === 'webhook')
      throw new ConflictError('Only its address starts this schedule; delete the schedule instead');
    await tx`UPDATE schedules SET webhook=NULL, webhook_secret=NULL, webhook_refused=NULL, webhook_refused_at=NULL WHERE id=${id}`;
    await dropWaiting(tx, id);
  });
  res.json({ ok: true });
});
scheduleRoutes.get('/schedules/:id/deliveries', async (req, res) => {
  const id = z.guid().parse(req.params.id);
  // Never the key or the chosen values: a message's text is only in its run.
  res.json(
    await sql`SELECT id, state, repeats, run_id AS "runId", received_at AS "receivedAt"
      FROM schedule_deliveries WHERE schedule_id=${id} ORDER BY received_at DESC, id LIMIT 20`,
  );
});
scheduleRoutes.put('/settings/webhooks', async (req, res) => {
  const value = webhookAddressSchema.parse(req.body);
  await db
    .insert(s.settings)
    .values({ key: 'webhooks', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true });
});
