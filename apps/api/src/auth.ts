import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type express from 'express';
import { hash, verify } from '@node-rs/argon2';
import { and, eq, lt, ne, or, sql as dsql } from 'drizzle-orm';
import { passwordProblem, roleSchema, usernameSchema, type AuthUser } from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import type { CallingRunner } from './runners.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** The signed-in account, set by the `/api/v1` cookie check (#135). */
      user?: AuthUser;
      /** The runner behind a `/runner/*` request or the doctor read (#67). */
      runner?: CallingRunner;
      /** The personal API token behind a `/api/v1` request made with one (#83). */
      apiToken?: { id: string; name: string };
    }
  }
}

export const SESSION_COOKIE = 'cf_session';
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
export const IDLE_MS = 7 * DAY_MS;
export const ABSOLUTE_MS = 30 * DAY_MS;
// last_seen_at is written at most this often, so a busy tab does not write on every poll.
const TOUCH_MS = 5 * MINUTE_MS;

// OWASP Password Storage Cheat Sheet: argon2id, m=19 MiB, t=2, p=1. The library default is argon2id.
const argon2Options = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
export const hashPassword = (password: string) => hash(password, argon2Options);
export const verifyPassword = (passwordHash: string, password: string) =>
  verify(passwordHash, password);
// Unknown usernames verify against this, so a login takes as long whether or not the user exists.
const dummyHash = hashPassword(randomBytes(16).toString('hex'));

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const equal = (a: string, b: string) => {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

type SessionRow = typeof s.authSessions.$inferSelect;
/** Whether a session may be used at `now`: past its absolute limit, idle too long, or ok. */
export function sessionState(row: Pick<SessionRow, 'expiresAt' | 'lastSeenAt'>, now = new Date()) {
  if (row.expiresAt <= now) return 'expired';
  if (now.getTime() - row.lastSeenAt.getTime() >= IDLE_MS) return 'idle';
  return 'ok';
}

export function readSessionToken(req: express.Request) {
  const prefix = `${SESSION_COOKIE}=`;
  return req.headers.cookie
    ?.split(/;\s*/)
    .find((x) => x.startsWith(prefix))
    ?.slice(prefix.length);
}

/** A new session for `userId`; returns the raw token for the cookie. Only its hash is stored. */
export async function createSession(userId: string, req: express.Request, now = new Date()) {
  const token = randomBytes(32).toString('base64url');
  await db.insert(s.authSessions).values({
    id: hashToken(token),
    userId,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + ABSOLUTE_MS),
    userAgent: req.headers['user-agent']?.slice(0, 200) ?? null,
    ip: req.ip ?? null,
  });
  return token;
}

/**
 * The account behind a raw session token while the session may be used, else null. A user
 * without a membership is not signed in.
 */
export async function sessionUser(
  token: string | undefined,
  now = new Date(),
): Promise<AuthUser | null> {
  if (!token) return null;
  const [row] = await db
    .select({ session: s.authSessions, username: s.users.username, member: s.memberships })
    .from(s.authSessions)
    .innerJoin(s.users, eq(s.users.id, s.authSessions.userId))
    .innerJoin(s.memberships, eq(s.memberships.userId, s.users.id))
    .where(eq(s.authSessions.id, hashToken(token)));
  if (!row || sessionState(row.session, now) !== 'ok') return null;
  if (now.getTime() - row.session.lastSeenAt.getTime() >= TOUCH_MS)
    await db
      .update(s.authSessions)
      .set({ lastSeenAt: now })
      .where(eq(s.authSessions.id, row.session.id));
  return {
    id: row.session.userId,
    username: row.username,
    role: roleSchema.parse(row.member.role),
    workspaceId: row.member.workspaceId,
  };
}

/** Ends every session of `userId` except `keepId` (none kept when it is undefined). */
export const endSessions = (userId: string, keepId?: string, client: Tx | typeof db = db) =>
  client
    .delete(s.authSessions)
    .where(
      and(eq(s.authSessions.userId, userId), keepId ? ne(s.authSessions.id, keepId) : undefined),
    );

/** Run by the worker's maintenance tick. */
export const deleteExpiredSessions = (now = new Date()) =>
  db
    .delete(s.authSessions)
    .where(
      or(
        lt(s.authSessions.expiresAt, now),
        lt(s.authSessions.lastSeenAt, new Date(now.getTime() - IDLE_MS)),
      ),
    );

/** The account for this username and password, or null; same work either way. */
export async function checkPassword(username: string, password: string) {
  const [user] = await db.select().from(s.users).where(eq(s.users.username, username));
  const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash), password);
  return ok && user ? user : null;
}

/** Sets a new password and ends the user's sessions except `keepId`. Throws on a policy problem. */
export async function setPassword(
  user: Pick<AuthUser, 'id' | 'username'>,
  password: string,
  keepId?: string,
) {
  const problem = passwordProblem(user.username, password);
  if (problem) throw new Error(problem);
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    await tx
      .update(s.users)
      .set({ passwordHash, passwordChangedAt: dsql`now()` })
      .where(eq(s.users.id, user.id));
    await endSessions(user.id, keepId, tx);
  });
}

/** Host-side recovery (`pnpm auth:reset-password`): new password, every session ended. */
export async function resetPassword(rawUsername: string, password: string) {
  const username = usernameSchema.parse(rawUsername);
  const [user] = await db.select().from(s.users).where(eq(s.users.username, username));
  if (!user) throw new Error(`No account named ${username}`);
  await setPassword(user, password);
}

/** Failed attempts per key (IP or username), in process: the API is one process. */
export function attemptLimiter(limit: number, windowMs: number) {
  const entries = new Map<string, { count: number; until: number }>();
  return {
    blocked: (key: string, now = Date.now()) => {
      const e = entries.get(key);
      return !!e && e.until > now && e.count >= limit;
    },
    fail: (key: string, now = Date.now()) => {
      const e = entries.get(key);
      entries.set(key, { count: e && e.until > now ? e.count + 1 : 1, until: now + windowMs });
      if (entries.size > 10_000)
        for (const [k, v] of entries) if (v.until <= now) entries.delete(k);
    },
    clear: (key: string) => entries.delete(key),
  };
}
