import { z } from 'zod';
import { projectRemoteSchema } from '../review-comment';
import type { DoctorThresholds } from './thresholds';
import type { DoctorFinding, DoctorSnapshot } from './types';

const count = z.number().int().nonnegative();
/** The runner's sizes of each project's CLAUDE.md with its imports; never the content (#145d). */
export const projectFilesReportSchema = z.object({
  projects: z.array(z.object({ projectId: z.guid(), lines: count, characters: count })).max(1000),
  errors: z.array(z.string().max(1000)).max(50),
  // #25: skill folders the project ships (`.claude/skills`, `.agents/skills`); runs load them.
  skills: z
    .array(z.object({ projectId: z.guid(), slugs: z.array(z.string().min(1).max(100)).max(200) }))
    .max(1000)
    .default([]),
  // #276: an older runner sends none.
  remotes: z.array(projectRemoteSchema).max(1000).default([]),
});
export type ProjectFilesReport = z.infer<typeof projectFilesReportSchema>;

export function claudeMdLong(snapshot: DoctorSnapshot, t: DoctorThresholds): DoctorFinding[] {
  return snapshot.projectFiles
    .filter((p) => p.lines > t.claudeMdLines || p.characters > t.claudeMdChars)
    .map((p) => ({
      ruleId: 'claude-md-long',
      severity: 'warn',
      projectName: p.project,
      title: `CLAUDE.md of ${p.project} is ${p.lines} lines, ${p.characters} characters`,
      evidence: {
        project: p.project,
        lines: p.lines,
        characters: p.characters,
        lineThreshold: t.claudeMdLines,
        characterThreshold: t.claudeMdChars,
      },
      fix: {
        kind: 'manual',
        steps: ['Move sections every session does not need into skills or reference files.'],
      },
    }));
}
