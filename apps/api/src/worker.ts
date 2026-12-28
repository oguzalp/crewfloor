import { PgBoss } from 'pg-boss';
import { z } from 'zod';
import { config, assertSecrets } from './config.js';
import { migrate } from './migrate.js';
import { dispatch } from './service.js';
import { scheduleMessageTick, scheduleTick } from './schedules.js';
import { pruneScheduleDeliveries } from './schedule-webhooks.js';
import { sql, closeDatabase } from './db.js';
import { taskSourceTick } from './task-sources.js';
import { workflowTick } from './workflows.js';
import { revertCheckTick } from './workflow-merge.js';
import { advanceBatch, batchesToAdvance, recordBatchError } from './batch-advance.js';
import { deleteExpiredSessions } from './auth.js';
import { pruneSessionContent } from './external-session-events.js';
import { pruneDeliveries } from './webhooks.js';
import { priceTick } from './model-prices.js';
import { queuedMessageTick } from './queued-messages.js';
import { quietTick } from './quiet-runs.js';
import {
  deliverNotifications,
  notificationTick,
  pruneNotifications,
} from './notification-delivery.js';
assertSecrets();
await migrate();
const boss = new PgBoss(config.databaseUrl);
boss.on('error', (e) => console.error('Queue error', e.message));
await boss.start();
await boss.createQueue('manager-tick');
// stately: at most one queued and one active job per batch (singletonKey).
await boss.createQueue('batch-advance', { policy: 'stately' });
await boss.work('batch-advance', async (jobs) => {
  for (const job of jobs) {
    const { batchId } = z.object({ batchId: z.guid() }).parse(job.data);
    try {
      await advanceBatch(batchId);
    } catch (e) {
      await recordBatchError(batchId, e);
      throw e;
    }
  }
});
// #179: a queue of its own, several at a time, so a slow address holds up neither dispatch nor
// another webhook.
await boss.createQueue('notify', { policy: 'stately' });
await boss.work('notify', { localConcurrency: 5 }, async (jobs) => {
  for (const job of jobs)
    await deliverNotifications(z.object({ channelId: z.guid() }).parse(job.data).channelId);
});
let lastRetention = 0;
let lastBatchCatchUp = 0;
let lastRevertCheck = 0;
await boss.work('manager-tick', async () => {
  await scheduleTick();
  await scheduleMessageTick();
  // Before dispatch so a step run queued this tick can launch in the same tick.
  await workflowTick();
  await queuedMessageTick();
  // Right after instances moved, so a finished item frees its slot within the same tick.
  const catchUp = Date.now() - lastBatchCatchUp > 60000;
  for (const batchId of await batchesToAdvance(catchUp))
    await boss.send(
      'batch-advance',
      { batchId },
      { singletonKey: batchId, retryLimit: 2, retryDelay: 5 },
    );
  if (catchUp) lastBatchCatchUp = Date.now();
  await dispatch();
  await quietTick();
  await priceTick();
  for (const channelId of await notificationTick())
    await boss.send('notify', { channelId }, { singletonKey: channelId, retryLimit: 0 });
  await taskSourceTick();
  // An offline runner is asked again next tick, not an hour later.
  if (Date.now() - lastRevertCheck > 3600000 && (await revertCheckTick()))
    lastRevertCheck = Date.now();
  if (Date.now() - lastRetention > 3600000) {
    const [setting] = await sql`SELECT value FROM settings WHERE key='retention'`;
    const days = Number(setting?.value?.days || 30);
    await sql`DELETE FROM events WHERE at < now() - make_interval(days => ${days}) AND (run_id IS NULL OR run_id IN (SELECT id FROM runs WHERE status IN ('completed','failed','cancelled','interrupted')))`;
    await pruneSessionContent(days);
    await deleteExpiredSessions();
    await pruneDeliveries();
    await pruneScheduleDeliveries();
    await pruneNotifications();
    lastRetention = Date.now();
  }
});
const tick = () =>
  boss
    .send(
      'manager-tick',
      {},
      { singletonKey: 'tick', singletonSeconds: 5, retryLimit: 2, retryDelay: 5 },
    )
    .catch((e) => console.error(e.message));
await tick();
const timer = setInterval(tick, 5000);
console.log('Scheduler and dispatcher ready');
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, async () => {
    clearInterval(timer);
    await boss.stop();
    await closeDatabase();
    process.exit(0);
  });
