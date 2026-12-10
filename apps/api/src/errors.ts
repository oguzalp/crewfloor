import type express from 'express';
import { z } from 'zod';
import { redact } from '@crewfloor/shared';
import { NotFoundError } from './agents.js';

/** A write based on a stale read (optimistic concurrency); the client should reload or compare. */
export class ConflictError extends Error {}
/** A missing or wrong credential (401). */
export class UnauthorizedError extends Error {}
/** A valid credential that may not do this, such as a finished run's platform token (403). */
export class ForbiddenError extends Error {}

// Plain Error → 400, Unauthorized → 401, Forbidden → 403, NotFoundError → 404, ConflictError or
// unique violation → 409, other database errors → 500.
export function errorHandler(
  err: any,
  _req: express.Request,
  res: express.Response,
  _next: express.NextFunction,
) {
  const message =
    err instanceof z.ZodError
      ? err.issues.map((x) => x.message).join('; ')
      : err?.cause?.code === '23505'
        ? 'This name or path already exists'
        : String(err.message || 'Request failed');
  const databaseCode = err?.cause?.code || err?.code;
  const status =
    err instanceof UnauthorizedError
      ? 401
      : err instanceof ForbiddenError
        ? 403
        : err instanceof NotFoundError
          ? 404
          : err instanceof ConflictError || databaseCode === '23505'
            ? 409
            : databaseCode
              ? 500
              : 400;
  res.status(status).json({
    error:
      databaseCode && status === 500
        ? 'Database request failed; check service health before retrying'
        : redact(message),
    ...(err instanceof z.ZodError && {
      issues: err.issues.map(({ path, message }) => ({ path, message: redact(message) })),
    }),
  });
}
