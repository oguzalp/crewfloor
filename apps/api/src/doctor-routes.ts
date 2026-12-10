import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { projectFilesReportSchema, redact } from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';
import { doctorReport } from './doctor.js';
import { applyDoctorFix, dismissFinding, undoDoctorFix } from './doctor-fix.js';

/** Agent-configuration findings (#145); the runner token may read `GET /doctor` only. */
export const doctorRoutes = Router();

doctorRoutes.get('/doctor', async (req, res) => {
  const { agentId } = z.object({ agentId: z.guid().optional() }).parse(req.query);
  res.json(await doctorReport(agentId));
});
doctorRoutes.post('/doctor/fix', async (req, res) => {
  res.json(await applyDoctorFix(req.body));
});
doctorRoutes.post('/doctor/undo', async (req, res) => {
  res.json(await undoDoctorFix(req.body));
});
doctorRoutes.post('/doctor/dismiss', async (req, res) => {
  res.json(await dismissFinding(req.body));
});

// The runner measures each project's CLAUDE.md on the host (#145d); paths go to their own runner only.
doctorRoutes.get('/runner/projects', async (req, res) => {
  res.json(
    await db
      .select({ id: s.projects.id, path: s.projects.path })
      .from(s.projects)
      .where(eq(s.projects.runnerId, req.runner!.id)),
  );
});
doctorRoutes.post('/runner/project-files', async (req, res) => {
  const report = projectFilesReportSchema.parse(req.body);
  const value = { at: new Date().toISOString(), ...report, errors: report.errors.map(redact) };
  await db
    .insert(s.settings)
    .values({ key: 'projectFiles', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true });
});
