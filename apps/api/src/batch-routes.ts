import { Router } from 'express';
import { z } from 'zod';
import { createBatch, getBatch, listBatches, moveBatch } from './batches.js';

export const batchRoutes = Router();
const uuid = (raw: string) => z.guid().parse(raw);

batchRoutes.get('/batches', async (_req, res) => {
  res.json(await listBatches());
});
// Returns the preview (ordered items, skipped items, parallelism); `start: true` starts at once.
batchRoutes.post('/batches', async (req, res) => {
  res.status(201).json(await createBatch(req.body));
});
batchRoutes.get('/batches/:id', async (req, res) => {
  res.json(await getBatch(uuid(req.params.id)));
});
batchRoutes.post('/batches/:id/:action', async (req, res) => {
  const action = z.enum(['start', 'pause', 'resume', 'cancel']).parse(req.params.action);
  res.json(await moveBatch(uuid(req.params.id), action));
});
