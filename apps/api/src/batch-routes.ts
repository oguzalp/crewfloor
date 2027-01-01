import { Router } from 'express';
import { z } from 'zod';
import {
  createBatch,
  deleteBatch,
  deleteEndedBatches,
  getBatch,
  listBatches,
  moveBatch,
} from './batches.js';

export const batchRoutes = Router();
const uuid = (raw: string) => z.guid().parse(raw);

batchRoutes.get('/batches', async (_req, res) => {
  res.json(await listBatches());
});
// Returns the preview (ordered items, skipped items, parallelism); `start: true` starts at once.
batchRoutes.post('/batches', async (req, res) => {
  res.status(201).json(await createBatch(req.body, req.user?.id));
});
batchRoutes.get('/batches/:id', async (req, res) => {
  res.json(await getBatch(uuid(req.params.id)));
});
// Clears the past: deletes every done or cancelled batch. Open batches are never touched.
batchRoutes.delete('/batches', async (_req, res) => {
  res.json({ deleted: await deleteEndedBatches() });
});
batchRoutes.delete('/batches/:id', async (req, res) => {
  await deleteBatch(uuid(req.params.id));
  res.json({ ok: true });
});
batchRoutes.post('/batches/:id/:action', async (req, res) => {
  const action = z.enum(['start', 'pause', 'resume', 'cancel']).parse(req.params.action);
  res.json(await moveBatch(uuid(req.params.id), action, req.user?.id));
});
