import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, isNull, lt, or, sql as dsql } from 'drizzle-orm';
import { z } from 'zod';
import {
  createApiTokenSchema,
  roleSchema,
  type ApiToken,
  type CreatedApiToken,
} from '@crewfloor/shared';
import { db } from './db.js';
import { NotFoundError } from './agents.js';
import { UnauthorizedError } from './errors.js';
import * as s from './schema.js';

export type ApiTokenRow = typeof s.apiTokens.$inferSelect;

const DAY_MS = 86_400_000;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A fresh personal token (#177): `cf_pat_` + 32 random bytes; only its hash is stored. */
export function mintApiToken() {
  const token = `cf_pat_${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashToken(token), prefix: token.slice(0, 12) };
}

/** Whether a stored token may be used at `now`. Revoked wins over expired. */
export function tokenState(row: Pick<ApiTokenRow, 'expiresAt' | 'revokedAt'>, now = new Date()) {
  if (row.revokedAt && row.revokedAt <= now) return 'revoked';
  if (row.expiresAt && row.expiresAt <= now) return 'expired';
  return 'ok';
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
const view = ({ tokenHash: _hash, userId: _user, ...row }: ApiTokenRow): ApiToken => ({
  ...row,
  scopes: row.scopes as ApiToken['scopes'],
  createdAt: row.createdAt.toISOString(),
  lastUsedAt: iso(row.lastUsedAt),
  expiresAt: iso(row.expiresAt),
  revokedAt: iso(row.revokedAt),
});

/** The tokens `userId` owns; nobody sees another member's tokens. */
export async function listApiTokens(userId: string) {
  const rows = await db
    .select()
    .from(s.apiTokens)
    .where(eq(s.apiTokens.userId, userId))
    .orderBy(desc(s.apiTokens.createdAt));
  return rows.map(view);
}

export async function createApiToken(
  raw: unknown,
  userId: string,
  now = new Date(),
): Promise<CreatedApiToken> {
  const input = createApiTokenSchema.parse(raw);
  const { token, hash, prefix } = mintApiToken();
  const expiresAt =
    input.expiresInDays === null ? null : new Date(now.getTime() + input.expiresInDays * DAY_MS);
  const [row] = await db
    .insert(s.apiTokens)
    .values({
      name: input.name,
      scopes: input.scopes,
      tokenHash: hash,
      prefix,
      expiresAt,
      userId,
    })
    .returning();
  return { ...view(row), token };
}

/**
 * Revokes one of `userId`'s tokens; the next request with it gets 401. Revoking twice keeps the
 * first time. Another member's token is not found.
 */
export async function revokeApiToken(id: string, userId: string) {
  const [row] = await db
    .update(s.apiTokens)
    .set({ revokedAt: dsql`coalesce(${s.apiTokens.revokedAt}, now())` })
    .where(and(eq(s.apiTokens.id, z.guid().parse(id)), eq(s.apiTokens.userId, userId)))
    .returning();
  if (!row) throw new NotFoundError('API token not found');
  return view(row);
}

/**
 * The token row behind a raw bearer token with its owner's role, workspace and username, while it may be used and the
 * owner is a member; anything else is 401. Touches
 * `last_used_at` at most once a minute so busy clients do not write on every call.
 */
export async function authenticateApiToken(raw: string | undefined, now = new Date()) {
  const [found] = raw?.startsWith('cf_pat_')
    ? await db
        .select({
          token: s.apiTokens,
          role: s.memberships.role,
          workspaceId: s.memberships.workspaceId,
          username: s.users.username,
        })
        .from(s.apiTokens)
        .innerJoin(s.memberships, eq(s.memberships.userId, s.apiTokens.userId))
        .innerJoin(s.users, eq(s.users.id, s.apiTokens.userId))
        .where(eq(s.apiTokens.tokenHash, hashToken(raw)))
    : [];
  const row = found?.token;
  if (!row || tokenState(row, now) !== 'ok') throw new UnauthorizedError('Invalid API token');
  await db
    .update(s.apiTokens)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(s.apiTokens.id, row.id),
        or(
          isNull(s.apiTokens.lastUsedAt),
          lt(s.apiTokens.lastUsedAt, new Date(now.getTime() - 60_000)),
        ),
      ),
    );
  return {
    ...row,
    role: roleSchema.parse(found.role),
    workspaceId: found.workspaceId,
    username: found.username,
  };
}
