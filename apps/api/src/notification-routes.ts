import { Router } from 'express';
import { notificationItemsQuerySchema } from '@crewfloor/shared';
import { sql } from './db.js';
import {
  createNotificationChannel,
  deleteNotificationChannel,
  listNotificationChannels,
  testNotificationChannel,
  updateNotificationChannel,
} from './notification-channels.js';
import { notificationItems } from './notification-items.js';

export const notificationRoutes = Router();
// Webhooks are an admin's, reads included (roles.ts).
notificationRoutes.get('/notification-channels', async (_req, res) => {
  res.json(await listNotificationChannels());
});
notificationRoutes.post('/notification-channels', async (req, res) => {
  res.status(201).json(await createNotificationChannel(req.body));
});
notificationRoutes.patch('/notification-channels/:id', async (req, res) => {
  res.json(await updateNotificationChannel(req.params.id, req.body));
});
notificationRoutes.delete('/notification-channels/:id', async (req, res) => {
  res.json(await deleteNotificationChannel(req.params.id));
});
notificationRoutes.post('/notification-channels/:id/test', async (req, res) => {
  res.json(await testNotificationChannel(req.params.id));
});
/** What a browser shows as system notifications: the same items and words as a webhook. */
notificationRoutes.get('/notification-items', async (req, res) => {
  const { since, events } = notificationItemsQuerySchema.parse(req.query);
  const [clock] = await sql<{ now: Date }[]>`SELECT now() AS now`;
  const items = since && events.length ? await notificationItems(sql, events, since) : [];
  res.json({ now: clock!.now.toISOString(), items });
});
