/**
 * What extensions may import from the API (#17), as `@crewfloor/api/extension`. Everything else in
 * this folder can change without notice; a breaking change here raises EXTENSION_API_VERSION.
 */
export { Router } from 'express';
export { db, sql, type Tx } from './db.js';
export { NotFoundError } from './agents.js';
export { ConflictError, ForbiddenError } from './errors.js';
export type { ApiExtension } from './extensions.js';
