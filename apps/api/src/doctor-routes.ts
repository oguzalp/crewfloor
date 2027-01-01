import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { projectFilesReportSchema, redact, type ProjectFilesReport } from '@crewfloor/shared';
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
      // #158: a folder that is not there yet is nothing to measure.
      .where(and(eq(s.projects.runnerId, req.runner!.id), eq(s.projects.folderStatus, 'ready'))),
  );
});
// Each runner reports only its own projects (#55): entries for other projects are dropped, and
// the other runners' entries already stored are kept.
doctorRoutes.post('/runner/project-files', async (req, res) => {
  const report = projectFilesReportSchema.parse(req.body);
  await db.transaction(async (tx) => {
    const own = new Set(
      (
        await tx
          .select({ id: s.projects.id })
          .from(s.projects)
          .where(eq(s.projects.runnerId, req.runner!.id))
      ).map((p) => p.id),
    );
    const [row] = await tx
      .select()
      .from(s.settings)
      .where(eq(s.settings.key, 'projectFiles'))
      .for('update');
    const value = mergeProjectFiles(row?.value, report, own);
    await tx
      .insert(s.settings)
      .values({ key: 'projectFiles', value })
      .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  });
  res.json({ ok: true });
});

/** The stored report with this runner's projects replaced by its new entries. */
export function mergeProjectFiles(stored: unknown, report: ProjectFilesReport, own: Set<string>) {
  const previous = projectFilesReportSchema.safeParse(stored).data;
  const keep = <T extends { projectId: string }>(old: T[] = [], fresh: T[]) => [
    ...old.filter((x) => !own.has(x.projectId)),
    ...fresh.filter((x) => own.has(x.projectId)),
  ];
  return {
    at: new Date().toISOString(),
    projects: keep(previous?.projects, report.projects),
    skills: keep(previous?.skills, report.skills),
    remotes: keep(previous?.remotes, report.remotes),
    // shortcut: the last reporting runner's scan errors; key them by runner if two ever both fail.
    errors: report.errors.map(redact),
  };
}
