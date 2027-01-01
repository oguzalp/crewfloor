import express, { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  DELIVERABLE_HEADER,
  DELIVERABLE_MAX_BYTES,
  PLATFORM_TOKEN_HEADER,
  RUN_IMAGE_HEADER,
  RUN_IMAGE_MAX_BYTES,
} from '@crewfloor/shared';
import { suggestNote } from './agent-notes.js';
import { NotFoundError } from './agents.js';
import { addDeliverable } from './deliverable-upload.js';
import {
  comment,
  handoff,
  readTask,
  reportProgress,
  reportTests,
  requestApproval,
} from './platform.js';
import { proposePlan } from './ceo-plans.js';
import { assignTask } from './platform-assign.js';
import { addRunImage } from './run-images.js';
import { authorizeRun, type PlatformRun } from './platform-token.js';

// Mounted before requireAuth (index.ts): the run token checked here is the whole credential.
// The path keeps its /runner/ prefix so runners that are not yet updated still reach it.
export const platformRoutes = Router();

const tools: Record<string, (run: PlatformRun, body: unknown) => Promise<unknown>> = {
  read_task: readTask,
  report_progress: reportProgress,
  report_tests: reportTests,
  comment,
  handoff,
  assign_task: assignTask,
  request_approval: requestApproval,
  propose_plan: proposePlan,
  suggest_note: suggestNote,
};

// #159: the file itself is the body, so it has its own size limit. The token and the announced
// size are checked before the body is read.
const beforeUpload =
  (max: number, what: string): RequestHandler =>
  async (req, res, next) => {
    res.locals.run = await authorizeRun(
      z.guid().parse(req.params.id),
      req.get(PLATFORM_TOKEN_HEADER),
    );
    if (Number(req.get('content-length')) > max)
      throw new Error(`${what} can be at most ${max / 1024 / 1024} MB`);
    next();
  };
platformRoutes.post(
  '/runner/runs/:id/platform/add_deliverable',
  beforeUpload(DELIVERABLE_MAX_BYTES, 'A deliverable'),
  express.raw({ type: 'application/octet-stream', limit: DELIVERABLE_MAX_BYTES }),
  async (req, res) => {
    res.json(await addDeliverable(res.locals.run, req.get(DELIVERABLE_HEADER), req.body));
  },
);

// #284: not a tool: the runner sends the pictures it took out of a tool's result.
platformRoutes.post(
  '/runner/runs/:id/platform/run_image',
  beforeUpload(RUN_IMAGE_MAX_BYTES, 'A picture'),
  express.raw({ type: 'application/octet-stream', limit: RUN_IMAGE_MAX_BYTES }),
  async (req, res) => {
    res.json(await addRunImage(res.locals.run, req.get(RUN_IMAGE_HEADER), req.body));
  },
);

platformRoutes.post('/runner/runs/:id/platform/:tool', async (req, res) => {
  const tool = Object.hasOwn(tools, req.params.tool) ? tools[req.params.tool] : undefined;
  if (!tool) throw new NotFoundError('Unknown platform tool');
  const run = await authorizeRun(z.guid().parse(req.params.id), req.get(PLATFORM_TOKEN_HEADER));
  res.json(await tool(run, req.body ?? {}));
});
