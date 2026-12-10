import { z } from 'zod';
import { doctorDismissedSchema } from './fix';

const limit = (fallback: number) => z.number().int().positive().max(1_000_000).default(fallback);

/** Crewfloor heuristics, not provider limits; `settings.doctor.thresholds` overrides each one. */
export const doctorThresholdsSchema = z
  .object({
    mcpTools: limit(40),
    grantAllServerTools: limit(20),
    // About 2k tokens.
    instructionsChars: limit(8000),
    skillDescriptionChars: limit(300),
    pluginWideAgents: limit(5),
    // Measured rules look at an agent's last `runWindow` completed runs and stay silent below `minRuns`.
    runWindow: limit(20),
    minRuns: limit(10),
    contextTokens: limit(40_000),
    cacheHitPercent: limit(50),
    lightToolCalls: limit(5),
    lightOutputTokens: limit(2000),
    // A project's CLAUDE.md plus its imports, loaded into every session there.
    claudeMdLines: limit(300),
    claudeMdChars: limit(20_000),
  })
  .strict();
export type DoctorThresholds = z.infer<typeof doctorThresholdsSchema>;

/** `settings.doctor`; unknown keys pass, so a later slice's keys survive a write. */
export const doctorSettingsSchema = z
  .object({
    thresholds: doctorThresholdsSchema.prefault({}),
    dismissed: z.array(doctorDismissedSchema).default([]),
  })
  .passthrough();

export const doctorThresholds = (settings: unknown = {}) =>
  doctorSettingsSchema.parse(settings ?? {}).thresholds;
