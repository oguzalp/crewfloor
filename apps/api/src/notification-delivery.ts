import { sql } from './db.js';
import { sendTo } from './notification-channels.js';
import { fileItems, notificationItems } from './notification-items.js';

/** How long the first item waits for others, so a burst becomes one message. */
const GROUP_SECONDS = 3;
const ATTEMPTS = 3;
const RETRY_SECONDS = [10, 60];

/** #179, in the worker's tick: files new items and answers which webhooks have a message due. */
export async function notificationTick() {
  await fileItems();
  // Cut off while sending: it may have arrived, so it is not sent again.
  await sql`WITH cut AS (UPDATE notification_deliveries SET state='failed'
      WHERE state='sending' AND next_at < now() - interval '2 minutes' RETURNING channel_id)
    UPDATE notification_channels SET last_error_at=now(),
      last_error='Crewfloor stopped while sending; that message is not sent again'
    WHERE id IN (SELECT channel_id FROM cut)`;
  const due = await sql<{ id: string }[]>`
    SELECT DISTINCT d.channel_id AS id FROM notification_deliveries d
    JOIN notification_channels c ON c.id = d.channel_id AND c.enabled
    WHERE d.state='pending' AND d.next_at <= now()
      AND d.created_at <= now() - make_interval(secs => ${GROUP_SECONDS})`;
  return due.map((x) => x.id);
}

/** Sends everything due for one webhook as one message; tried three times. */
export async function deliverNotifications(channelId: string) {
  const claimed = await sql.begin(async (tx) => {
    const [channel] = await tx`SELECT id, format, address, events
      FROM notification_channels WHERE id=${channelId} AND enabled FOR UPDATE`;
    if (!channel) return null;
    const waiting = await tx<{ event: string; item_id: string }[]>`
      SELECT event, item_id FROM notification_deliveries
      WHERE channel_id=${channelId} AND state='pending' AND next_at <= now() FOR UPDATE`;
    // Filed rows were new for this webhook already, so only whether they still hold counts.
    const open = await notificationItems(tx, channel.events, new Date(0), {
      channelId,
      state: 'pending',
    });
    const due = new Set(waiting.map((x) => `${x.event}:${x.item_id}`));
    const items = open.filter((x) => due.has(`${x.event}:${x.id}`));
    const sending = new Set(items.map((x) => `${x.event}:${x.id}`));
    const mark = async (
      rows: Pick<(typeof waiting)[number], 'event' | 'item_id'>[],
      state: 'sending' | 'skipped',
    ) => {
      if (!rows.length) return;
      await tx`UPDATE notification_deliveries d SET state=${state}, next_at=now(),
          attempts=attempts + ${state === 'sending' ? 1 : 0}
        FROM unnest(${rows.map((x) => x.event)}::text[], ${rows.map((x) => x.item_id)}::uuid[]) AS k(event, item_id)
        WHERE d.channel_id=${channelId} AND d.event=k.event AND d.item_id=k.item_id`;
    };
    const isOpen = (x: (typeof waiting)[number]) => sending.has(`${x.event}:${x.item_id}`);
    await mark(waiting.filter(isOpen), 'sending');
    // Answered before it went out.
    await mark(
      waiting.filter((x) => !isOpen(x)),
      'skipped',
    );
    return { channel, items };
  });
  if (!claimed?.items.length) return;
  const { id, format, address } = claimed.channel;
  const error = await sendTo({ id, format, address }, claimed.items);
  // Only one job per webhook runs at a time, so these are the rows claimed above.
  if (!error)
    await sql`UPDATE notification_deliveries SET state='sent' WHERE channel_id=${id} AND state='sending'`;
  else
    await sql`UPDATE notification_deliveries SET
        state=CASE WHEN attempts >= ${ATTEMPTS} THEN 'failed'
          WHEN EXISTS (SELECT 1 FROM notification_channels c WHERE c.id=${id} AND c.enabled) THEN 'pending'
          ELSE 'skipped' END,
        next_at=now() + make_interval(secs => (${RETRY_SECONDS}::int[])[least(attempts, ${RETRY_SECONDS.length})])
      WHERE channel_id=${id} AND state='sending'`;
}

/** Past the day items are looked for, a row is only needed while its request is still open. */
export async function pruneNotifications() {
  await sql`DELETE FROM notification_deliveries d WHERE created_at < now() - interval '7 days'
    AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.id = d.item_id AND a.decision IS NULL)`;
}
