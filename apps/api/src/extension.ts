/**
 * What extensions may import from the API (#17), as `@crewfloor/api/extension`. Everything else in
 * this folder can change without notice; a breaking change here raises EXTENSION_API_VERSION.
 */
export { Router } from 'express';
/** Drizzle's `sql`, for queries on `db` and `tx`; `sql` below is the plain postgres.js client. */
export { sql as dsql } from 'drizzle-orm';
export { db, sql, type Tx } from './db.js';
export { NotFoundError } from './agents.js';
export { ConflictError, ForbiddenError } from './errors.js';
export { callingRunner, sendRunnerCommand } from './extension-commands.js';
export type { ApiExtension } from './extensions.js';
export type { RunAdditions, StartingRun } from './extension-runs.js';
