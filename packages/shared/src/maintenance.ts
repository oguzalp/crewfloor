import { z } from 'zod';

/** A file name in the repository's `backups/` folder; never a path, so it cannot traverse. */
export const backupFileName = /^crewfloor-[\w.-]+\.sql$/;
export const backupFileSchema = z.string().max(200).regex(backupFileName, 'Invalid backup file');
export const backupEntrySchema = z
  .object({
    file: backupFileSchema,
    size: z.number().int().nonnegative(),
    modifiedAt: z.string().datetime(),
  })
  .strict();
/** The last backup or restore the host runner ran, as reported in its heartbeat. */
export const maintenanceSchema = z
  .object({
    kind: z.enum(['backup', 'restore']),
    file: backupFileSchema.optional(),
    at: z.string().datetime(),
    ok: z.boolean(),
    error: z.string().max(2000).optional(),
  })
  .strict();
export type BackupEntry = z.infer<typeof backupEntrySchema>;
export type MaintenanceResult = z.infer<typeof maintenanceSchema>;
