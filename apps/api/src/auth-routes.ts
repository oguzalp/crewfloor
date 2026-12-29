import express, { Router } from 'express';
import { and, desc, eq, isNull, sql as dsql } from 'drizzle-orm';
import { z } from 'zod';
import {
  changePasswordSchema,
  loginSchema,
  setupSchema,
  type AuthSession,
  type AuthStatus,
  type AuthUser,
} from '@crewfloor/shared';
import { config, DEMO_GUEST } from './config.js';
import { db } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError, UnauthorizedError } from './errors.js';
import {
  ABSOLUTE_MS,
  attemptLimiter,
  checkPassword,
  createSession,
  endSessions,
  equal,
  hashPassword,
  hashToken,
  readSessionToken,
  SESSION_COOKIE,
  sessionState,
  sessionUser,
  setPassword,
} from './auth.js';
import * as s from './schema.js';
import { requiredRole, roleAllows, tokenScopeFor } from './roles.js';
import { authenticateApiToken } from './api-tokens.js';
import { takeCall } from './request-limits.js';
import { resolveRunner, runnerMayCall } from './runners.js';

export const ipAttempts = attemptLimiter(10, 60_000);
const userAttempts = attemptLimiter(5, 15 * 60_000);
const cookieOptions = {
  httpOnly: true,
  sameSite: 'strict' as const,
  path: '/',
  secure: config.origin.startsWith('https:'),
};
export const tooMany = (res: express.Response) =>
  res.status(429).json({ error: 'Too many attempts; try again later' });
export const currentSessionId = (req: express.Request) => hashToken(readSessionToken(req) ?? '');

export async function startSession(
  req: express.Request,
  res: express.Response,
  user: Pick<AuthUser, 'id' | 'username'>,
) {
  // Always a new id, so a cookie planted before sign-in is never promoted (no fixation).
  res.cookie(SESSION_COOKIE, await createSession(user.id, req), {
    ...cookieOptions,
    maxAge: ABSOLUTE_MS,
  });
  res.json({ user: { id: user.id, username: user.username } });
}

/**
 * `/api/v1` gate: runner routes take a runner bearer (#67: `RUNNER_TOKEN` or a live `cf_run_`
 * token), everything else a session cookie whose member's role allows the request (`requiredRole`).
 */
export const requireAuth: express.RequestHandler = async (req, res, next) => {
  const header = req.headers.authorization || '';
  const runner =
    header.startsWith('Bearer ') && !header.startsWith('Bearer cf_pat_')
      ? await resolveRunner(header.slice(7))
      : undefined;
  if (req.path.startsWith('/runner/')) {
    if (!runner) return res.status(401).json({ error: 'Authentication required' });
    if (!runnerMayCall(runner, req.path))
      return res.status(403).json({ error: 'Only the default runner reports host-level results' });
    req.runner = runner;
    return next();
  }
  // A runner token also reads the doctor (#145): exact GET path only, so no case or slash variant widens it.
  if (req.method === 'GET' && req.path === '/doctor' && runner) return next();
  if (header.startsWith('Bearer cf_pat_')) return tokenAuth(req, res, next, header.slice(7));
  const user = await sessionUser(readSessionToken(req));
  if (!user) return res.status(401).json({ error: 'Authentication required' });
  // A disallowed Origin is refused earlier; a cookie write must prove it comes from the app itself.
  const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (unsafe && !req.headers.origin && req.headers['sec-fetch-site'] !== 'same-origin')
    return res.status(403).json({ error: 'Cross-site request refused' });
  // The demo guest is shared by every visitor: no password or session changes either.
  if (demoRefuses(user, req.method, req.path))
    return res.status(403).json({ error: 'This is a read-only demo' });
  const needed = requiredRole(req.method, req.path);
  if (!roleAllows(user.role, needed))
    return res.status(403).json({ error: `Your role (${user.role}) cannot do this` });
  req.user = user;
  next();
};

/**
 * A personal API token on `/api/v1` (#83). The cookie is ignored; there is no ambient credential,
 * so writes need no Origin. The token's scope and its owner's role must both allow the request.
 */
async function tokenAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
  raw: string,
) {
  let row;
  try {
    row = await authenticateApiToken(raw);
  } catch (e) {
    if (!(e instanceof UnauthorizedError)) throw e;
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ error: 'A valid Crewfloor API token is required' });
  }
  const needed = tokenScopeFor(req.method, req.path);
  if (needed === 'never')
    return res.status(403).json({ error: 'API tokens cannot make this request' });
  // A viewer's token keeps only `read`, whatever scopes it was created with (#66).
  const scopes = row.role === 'viewer' ? row.scopes.filter((x) => x === 'read') : row.scopes;
  if (!scopes.includes(needed))
    return res.status(403).json({ error: `This API token needs the ${needed} scope` });
  const user: AuthUser = {
    id: row.userId!,
    username: row.username,
    role: row.role,
    workspaceId: row.workspaceId,
  };
  if (demoRefuses(user, req.method, req.path))
    return res.status(403).json({ error: 'This is a read-only demo' });
  if (!roleAllows(user.role, requiredRole(req.method, req.path)))
    return res.status(403).json({ error: `Your role (${user.role}) cannot do this` });
  const retryIn = takeCall(row.id);
  if (retryIn)
    return res
      .set('Retry-After', String(retryIn))
      .status(429)
      .json({ error: `Rate limit, retry in ${retryIn} s` });
  req.user = user;
  req.apiToken = { id: row.id, name: row.name };
  next();
}

/** In a demo, a viewer may only read and sign out (sign-out ends its own session only). */
export function demoRefuses(
  user: Pick<AuthUser, 'role'>,
  method: string,
  path: string,
  demo = config.demo,
) {
  if (!demo || user.role !== 'viewer') return false;
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return false;
  return path.toLowerCase().replace(/\/+$/, '') !== '/auth/logout';
}

// New guest sessions per client address, so a script cannot fill the table. Generous: behind a
// tunnel or a proxy that is not trusted, every visitor can arrive from the same address.
const guestStarts = attemptLimiter(500, 60 * 60_000);

/**
 * Demo only: signs a visitor without a session in as the shared guest account, which must be a
 * viewer. Answers undefined when there is no such account yet or the address made too many.
 */
async function startGuestSession(req: express.Request, res: express.Response) {
  const ip = req.ip || 'local';
  if (guestStarts.blocked(ip)) return undefined;
  const [guest] = await db
    .select({ id: s.users.id, username: s.users.username, member: s.memberships })
    .from(s.users)
    .innerJoin(s.memberships, eq(s.memberships.userId, s.users.id))
    .where(eq(s.users.username, DEMO_GUEST));
  if (guest?.member.role !== 'viewer') return undefined;
  guestStarts.fail(ip);
  res.cookie(SESSION_COOKIE, await createSession(guest.id, req), {
    ...cookieOptions,
    maxAge: ABSOLUTE_MS,
  });
  const user: AuthUser = {
    id: guest.id,
    username: guest.username,
    role: 'viewer',
    workspaceId: guest.member.workspaceId,
  };
  return user;
}

/** Mounted before `requireAuth`: status, first-time setup and sign-in. */
export const publicAuthRoutes = Router();
publicAuthRoutes.get('/auth/status', async (req, res) => {
  const [existing] = await db.select({ id: s.users.id }).from(s.users).limit(1);
  let user = await sessionUser(readSessionToken(req));
  if (!user && config.demo) user = (await startGuestSession(req, res)) ?? null;
  const status: AuthStatus = {
    setupRequired: !existing,
    ...(user && { user }),
    ...(config.demo && { demo: true }),
  };
  res.json(status);
});
publicAuthRoutes.post('/auth/setup', async (req, res) => {
  const ip = req.ip || 'local';
  if (ipAttempts.blocked(ip)) return tooMany(res);
  const input = setupSchema.parse(req.body);
  if (!equal(input.appToken, config.appToken)) {
    ipAttempts.fail(ip);
    throw new UnauthorizedError('Incorrect setup token; use APP_TOKEN from .env');
  }
  const passwordHash = await hashPassword(input.password);
  const user = await db.transaction(async (tx) => {
    // No user row exists to lock yet, so an advisory lock serialises concurrent setups.
    await tx.execute(dsql`SELECT pg_advisory_xact_lock(135135)`);
    const [existing] = await tx.select({ id: s.users.id }).from(s.users).limit(1);
    if (existing) throw new ConflictError('An account already exists; sign in instead');
    const [row] = await tx
      .insert(s.users)
      .values({ username: input.username, passwordHash })
      .returning();
    // The first account owns the one workspace and any token made before accounts existed.
    const [workspace] = await tx.select({ id: s.workspaces.id }).from(s.workspaces).limit(1);
    await tx
      .insert(s.memberships)
      .values({ workspaceId: workspace.id, userId: row.id, role: 'owner' });
    await tx.update(s.apiTokens).set({ userId: row.id }).where(isNull(s.apiTokens.userId));
    return row;
  });
  await startSession(req, res, user);
});
publicAuthRoutes.post('/auth/login', async (req, res) => {
  const ip = req.ip || 'local';
  const input = loginSchema.parse(req.body);
  if (ipAttempts.blocked(ip) || userAttempts.blocked(input.username)) return tooMany(res);
  // Counted before the password is checked, so requests sent at once are limited too.
  ipAttempts.fail(ip);
  userAttempts.fail(input.username);
  const user = await checkPassword(input.username, input.password);
  if (!user) throw new UnauthorizedError('Incorrect username or password');
  ipAttempts.clear(ip);
  userAttempts.clear(input.username);
  await startSession(req, res, user);
});

/** Mounted after `requireAuth`, so `req.user` is set. */
export const authRoutes = Router();
const signedIn = (req: express.Request) => {
  if (!req.user) throw new UnauthorizedError('Authentication required');
  return req.user;
};
authRoutes.post('/auth/logout', async (req, res) => {
  await db.delete(s.authSessions).where(eq(s.authSessions.id, currentSessionId(req)));
  res.clearCookie(SESSION_COOKIE, cookieOptions);
  res.json({ ok: true });
});
authRoutes.post('/auth/password', async (req, res) => {
  const user = signedIn(req);
  const input = changePasswordSchema.parse(req.body);
  if (userAttempts.blocked(user.username)) return tooMany(res);
  userAttempts.fail(user.username);
  if (!(await checkPassword(user.username, input.currentPassword)))
    throw new Error('Current password is incorrect');
  userAttempts.clear(user.username);
  await setPassword(user, input.newPassword, currentSessionId(req));
  res.json({ ok: true });
});
authRoutes.get('/auth/sessions', async (req, res) => {
  const user = signedIn(req);
  const current = currentSessionId(req);
  const rows = await db
    .select()
    .from(s.authSessions)
    .where(eq(s.authSessions.userId, user.id))
    .orderBy(desc(s.authSessions.lastSeenAt));
  const sessions: AuthSession[] = rows
    // A demo account is shared: other visitors' browsers are none of this visitor's business.
    .filter((row) => sessionState(row) === 'ok' && (!config.demo || row.id === current))
    .map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      userAgent: row.userAgent,
      current: row.id === current,
    }));
  res.json(sessions);
});
authRoutes.delete('/auth/sessions/:id', async (req, res) => {
  const user = signedIn(req);
  const id = z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .parse(req.params.id);
  const deleted = await db
    .delete(s.authSessions)
    .where(and(eq(s.authSessions.id, id), eq(s.authSessions.userId, user.id)))
    .returning({ id: s.authSessions.id });
  if (!deleted.length) throw new NotFoundError('Session not found');
  res.json({ ok: true });
});
authRoutes.post('/auth/sessions/revoke-others', async (req, res) => {
  await endSessions(signedIn(req).id, currentSessionId(req));
  res.json({ ok: true });
});
