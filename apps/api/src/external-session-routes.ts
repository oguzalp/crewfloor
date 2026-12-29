import { Router } from 'express';
import { z } from 'zod';
import { localCaptureSchema, localProviderSchema } from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';
import {
  deleteCapturedContent,
  listSessionEvents,
  requestTranscriptLoad,
  removeSession,
  removeStaleSessions,
} from './external-session-events.js';

/** External session content (#236): capture level, paged reading and deletion per provider. */
export const externalSessionRoutes = Router();

export const sessionEventsPageSchema = z.object({
  after: z.coerce.number().int().min(0).default(0),
  /** `latest`, or a `seq`: read backwards from there instead of forwards from `after`. */
  before: z.union([z.literal('latest'), z.coerce.number().int().min(1)]).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

externalSessionRoutes.get('/sessions/:id/events', async (req, res) => {
  const id = z.string().min(1).max(400).parse(req.params.id);
  const { after, before, limit } = sessionEventsPageSchema.parse(req.query);
  res.json(await listSessionEvents(id, after, limit, before));
});

// #242: the runner reads the file and sends its content like any other session event.
externalSessionRoutes.post('/sessions/:id/transcript', async (req, res) => {
  await requestTranscriptLoad(z.string().min(1).max(400).parse(req.params.id));
  res.status(202).json({ ok: true });
});

// #284: hides an external session and its subagents and deletes their captured content.
externalSessionRoutes.delete('/sessions/:id', async (req, res) => {
  res.json(await removeSession(z.string().min(1).max(400).parse(req.params.id)));
});

externalSessionRoutes.post('/sessions/remove-stale', async (req, res) => {
  const { hours } = z
    .object({
      hours: z
        .number()
        .int()
        .min(1)
        .max(24 * 365)
        .default(24),
    })
    .parse(req.body ?? {});
  res.json(await removeStaleSessions(hours));
});

// The level lives on the host with the hook settings; the runner applies it like enable/disable.
externalSessionRoutes.post('/observation/local/capture', async (req, res) => {
  const payload = localCaptureSchema.parse(req.body);
  await db.insert(s.commands).values({ type: 'observe-capture', payload });
  res.status(202).json({ ok: true });
});

externalSessionRoutes.delete('/observation/local/:provider/content', async (req, res) => {
  const provider = localProviderSchema.parse(req.params.provider);
  res.json({ deleted: await deleteCapturedContent(provider) });
});
