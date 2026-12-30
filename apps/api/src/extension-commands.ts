import type { Request } from 'express';
import { db, type Tx } from './db.js';
import type { CallingRunner } from './runners.js';
import * as s from './schema.js';

/**
 * Asks a runner to run an extension's command (#17). It goes to the default runner unless
 * `runnerId` names one. The payload is stored, so it must never hold a secret.
 */
export async function sendRunnerCommand(
  extensionId: string,
  command: string,
  payload: object = {},
  { runnerId, tx = db }: { runnerId?: string; tx?: Tx | typeof db } = {},
) {
  await tx
    .insert(s.commands)
    .values({ type: `extension.${extensionId}.${command}`, payload, runnerId });
}

/** The runner behind a request to an extension's `runnerRoutes`. */
export const callingRunner = (req: Request) => (req as { runner?: CallingRunner }).runner!;
