import { Router } from 'express';
import { z } from 'zod';
import { PLATFORM_TOKEN_HEADER } from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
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
};

platformRoutes.post('/runner/runs/:id/platform/:tool', async (req, res) => {
  const tool = Object.hasOwn(tools, req.params.tool) ? tools[req.params.tool] : undefined;
  if (!tool) throw new NotFoundError('Unknown platform tool');
  const run = await authorizeRun(z.guid().parse(req.params.id), req.get(PLATFORM_TOKEN_HEADER));
  res.json(await tool(run, req.body ?? {}));
});
