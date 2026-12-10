import express, { Router } from 'express';
import { and, desc, eq, lt } from 'drizzle-orm';
import { auditQuerySchema, roleRank, type AuditEntry, type Role } from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';

const safeMethods = ['GET', 'HEAD', 'OPTIONS'];

// First match wins. Anything not listed is a write a member may make.
const writeRules: [RegExp, Role][] = [
  [/^\/settings\/(backup|restore)$/, 'owner'],
  // Starting and cancelling workflow instances is running work, not configuring it.
  [/^\/workflows\/[^/]+\/instances(\/|$)/, 'member'],
  [
    /^\/(agents|agent-templates|departments|connections|mcp-servers|host-plugins|skills|settings|budgets|price-book|task-sources|task-imports|projects|schedules|observation|sessions|workflows|runners)(\/|$)/,
    'admin',
  ],
  [/^\/doctor\/(fix|undo)$/, 'admin'],
];

/**
 * The lowest role that may make this `/api/v1` request (`path` is relative to `/api/v1`).
 * Express routes ignore case and a trailing slash, so the path is normalised the same way.
 */
export function requiredRole(method: string, path: string): Role {
  const p = path.toLowerCase().replace(/\/+$/, '');
  if (p.startsWith('/auth/')) return 'viewer';
  if (p === '/audit') return 'admin';
  // Reads too: the member list and open invites are the owner's alone.
  if (/^\/(members|invites)(\/|$)/.test(p)) return 'owner';
  if (safeMethods.includes(method.toUpperCase())) return 'viewer';
  return writeRules.find(([pattern]) => pattern.test(p))?.[1] ?? 'member';
}

export const roleAllows = (role: Role, needed: Role) => roleRank(role) >= roleRank(needed);

/** Mounted after `requireAuth`: one `audit_log` row per successful write by a signed-in user. */
export const auditWrites: express.RequestHandler = (req, res, next) => {
  const user = req.user;
  if (!user || safeMethods.includes(req.method)) return next();
  const path = req.originalUrl.split('?')[0].slice(0, 300);
  // shortcut: audit row is written after the response and can be lost if the insert fails; write it in the action's transaction if audit must be complete
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    db.insert(s.auditLog)
      .values({
        workspaceId: user.workspaceId,
        userId: user.id,
        username: user.username,
        method: req.method,
        path,
        status: res.statusCode,
      })
      .catch((e: unknown) =>
        console.error('Audit row not written:', e instanceof Error ? e.message : 'unknown error'),
      );
  });
  next();
};

/** `GET /audit` (admin and up, by the policy above): newest first, `before` pages back. */
export const auditRoutes = Router();
auditRoutes.get('/audit', async (req, res) => {
  const { before, limit } = auditQuerySchema.parse(req.query);
  const rows = await db
    .select()
    .from(s.auditLog)
    .where(
      and(
        eq(s.auditLog.workspaceId, req.user!.workspaceId),
        before ? lt(s.auditLog.id, before) : undefined,
      ),
    )
    .orderBy(desc(s.auditLog.id))
    .limit(limit);
  const entries: AuditEntry[] = rows.map(({ workspaceId: _ws, ...row }) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
  res.json(entries);
});
