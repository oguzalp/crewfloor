import { randomUUID } from 'node:crypto';
import { asc, eq, sql as dsql } from 'drizzle-orm';
import { z } from 'zod';
import {
  createNotificationChannelSchema,
  updateNotificationChannelSchema,
  type NotificationChannel,
  type NotificationItem,
} from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { secretKeyWarning } from './config.js';
import { db, sql } from './db.js';
import { fileItems } from './notification-items.js';
import {
  checkedHost,
  notificationFailure,
  notificationRequest,
  parseAddress,
  postJson,
} from './notification-send.js';
import { seal, tryOpen } from './secret-box.js';
import * as s from './schema.js';

const c = s.notificationChannels;
// The sealed address is left out here, so no route can return it.
const view = {
  id: c.id,
  name: c.name,
  format: c.format,
  events: c.events,
  enabled: c.enabled,
  lastSentAt: c.lastSentAt,
  lastError: c.lastError,
  lastErrorAt: c.lastErrorAt,
};
type Row = { [K in keyof typeof view]: (typeof c.$inferSelect)[K] };
const shown = (row: Row): NotificationChannel => ({
  ...row,
  lastSentAt: row.lastSentAt?.toISOString() ?? null,
  lastErrorAt: row.lastErrorAt?.toISOString() ?? null,
});

export async function listNotificationChannels() {
  const rows = await db.select(view).from(c).orderBy(asc(c.name), asc(c.id));
  // Without the key an address cannot be sealed, so none can be added.
  return { canStore: !secretKeyWarning(), channels: rows.map(shown) };
}

async function load(id: string) {
  const [row] = await db
    .select()
    .from(c)
    .where(eq(c.id, z.guid().parse(id)));
  if (!row) throw new NotFoundError('Webhook not found');
  return row;
}

export async function createNotificationChannel(body: unknown) {
  const { address, ...input } = createNotificationChannelSchema.parse(body);
  await checkedHost(parseAddress(address, input.format));
  const id = randomUUID();
  const [row] = await db
    .insert(c)
    .values({ ...input, id, address: seal(address, id) })
    .returning(view);
  return shown(row!);
}

export async function updateNotificationChannel(id: string, body: unknown) {
  const { address, ...input } = updateNotificationChannelSchema.parse(body);
  const old = await load(id);
  const format = input.format ?? old.format;
  const target = address ?? tryOpen(old.address, old.id);
  if (address !== undefined || input.format) {
    const url = parseAddress(target ?? '', format);
    if (address !== undefined) await checkedHost(url);
  }
  const turnedOn = input.enabled === true && !old.enabled;
  const added = input.events?.some((e) => !old.events.includes(e));
  // File what the old events still owe before the starting point moves.
  if (added && old.enabled) await fileItems(old.id);
  const [row] = await db
    .update(c)
    .set({
      ...input,
      ...(address !== undefined ? { address: seal(address, old.id), lastError: null } : {}),
      ...(turnedOn || added ? { activeSince: dsql`now()` } : {}),
    })
    .where(eq(c.id, old.id))
    .returning(view);
  if (!row) throw new NotFoundError('Webhook not found');
  if (input.enabled === false)
    await sql`UPDATE notification_deliveries SET state='skipped' WHERE channel_id=${old.id} AND state='pending'`;
  return shown(row);
}

export async function deleteNotificationChannel(id: string) {
  const { id: found } = await load(id);
  await db.delete(c).where(eq(c.id, found));
  return { ok: true };
}

/** Sends one test message now; a refusal is an answer, not an error of this request. */
export async function testNotificationChannel(id: string) {
  const row = await load(id);
  const item: NotificationItem = {
    event: 'needs_you',
    id: randomUUID(),
    title: 'Crewfloor can reach you here',
    agent: null,
    task: 'This is a test message.',
    path: '/settings/notifications',
    at: new Date().toISOString(),
  };
  const error = await sendTo(row, [item]);
  return { ok: !error, error };
}

/** Sends one message and notes the outcome on the webhook. The error, or null when it went out. */
export async function sendTo(
  row: Pick<typeof c.$inferSelect, 'id' | 'format' | 'address'>,
  items: NotificationItem[],
) {
  let error: string | null = null;
  const address = tryOpen(row.address, row.id);
  if (!address) error = 'The stored address cannot be read with this CREWFLOOR_SECRET_KEY';
  else
    try {
      const { url, body } = notificationRequest(
        row.format,
        parseAddress(address, row.format),
        items,
      );
      await postJson(url, body);
    } catch (e) {
      error = notificationFailure(e);
    }
  await db
    .update(c)
    .set(
      error
        ? { lastError: error, lastErrorAt: dsql`now()` }
        : { lastError: null, lastErrorAt: null, lastSentAt: dsql`now()` },
    )
    .where(eq(c.id, row.id));
  return error;
}
