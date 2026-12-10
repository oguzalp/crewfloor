import { randomBytes } from 'node:crypto';
import express, { Router } from 'express';
import { and, asc, eq, gt, isNull, sql as dsql } from 'drizzle-orm';
import { z } from 'zod';
import {
  acceptInviteSchema,
  createInviteSchema,
  memberRoleSchema,
  roleSchema,
  type AuthUser,
  type CreatedInvite,
  type Invite,
  type Member,
} from '@crewfloor/shared';
import { config } from './config.js';
import { db, type Tx } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError, ForbiddenError } from './errors.js';
import { hashPassword, hashToken } from './auth.js';
import { ipAttempts, startSession, tooMany } from './auth-routes.js';
import * as s from './schema.js';

const INVITE_DAYS = 7;
const userId = z.guid();
type MembershipRow = typeof s.memberships.$inferSelect;

/**
 * Runs a member change with every membership of the workspace read under one lock, so two
 * concurrent changes can never leave the workspace without an owner. The caller's role is
 * checked again under the lock: it may have been demoted since `requireAuth` ran.
 */
function withMembers<T>(user: AuthUser, fn: (tx: Tx, members: MembershipRow[]) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(dsql`SELECT pg_advisory_xact_lock(66066)`);
    const members = await tx
      .select()
      .from(s.memberships)
      .where(eq(s.memberships.workspaceId, user.workspaceId));
    if (members.find((m) => m.userId === user.id)?.role !== 'owner')
      throw new ForbiddenError(`Your role (${user.role}) cannot do this`);
    return fn(tx, members);
  });
}

/** The member `id` with the other owners that would remain once it changes; 404 when not a member. */
function target(members: MembershipRow[], id: string) {
  const member = members.find((m) => m.userId === id);
  if (!member) throw new NotFoundError('Member not found');
  const otherOwners = members.filter((m) => m.role === 'owner' && m.userId !== id).length;
  return { member, otherOwners };
}

const inviteView = (row: typeof s.invites.$inferSelect): Invite => ({
  id: row.id,
  role: roleSchema.parse(row.role),
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
});

/** Owner only, by the role policy (`roles.ts`). Mounted after `requireAuth`. */
export const memberRoutes = Router();
memberRoutes.get('/members', async (req, res) => {
  const rows = await db
    .select({ member: s.memberships, username: s.users.username })
    .from(s.memberships)
    .innerJoin(s.users, eq(s.users.id, s.memberships.userId))
    .where(eq(s.memberships.workspaceId, req.user!.workspaceId))
    .orderBy(asc(s.memberships.createdAt));
  const members: Member[] = rows.map(({ member, username }) => ({
    id: member.userId,
    username,
    role: roleSchema.parse(member.role),
    createdAt: member.createdAt.toISOString(),
  }));
  res.json(members);
});
memberRoutes.patch('/members/:userId', async (req, res) => {
  const id = userId.parse(req.params.userId);
  const { role } = memberRoleSchema.parse(req.body);
  await withMembers(req.user!, async (tx, members) => {
    const { member, otherOwners } = target(members, id);
    if (member.role === 'owner' && role !== 'owner' && !otherOwners)
      throw new ConflictError('The last owner cannot be demoted; make another member owner first');
    await tx
      .update(s.memberships)
      .set({ role })
      .where(and(eq(s.memberships.workspaceId, member.workspaceId), eq(s.memberships.userId, id)));
  });
  res.json({ ok: true });
});
memberRoutes.delete('/members/:userId', async (req, res) => {
  const id = userId.parse(req.params.userId);
  if (id === req.user!.id) throw new ConflictError('You cannot remove yourself');
  await withMembers(req.user!, async (tx, members) => {
    const { member, otherOwners } = target(members, id);
    if (member.role === 'owner' && !otherOwners)
      throw new ConflictError('The last owner cannot be removed');
    // One workspace: removing the member deletes the account, which ends its sessions and tokens.
    await tx.delete(s.users).where(eq(s.users.id, id));
  });
  res.json({ ok: true });
});

memberRoutes.get('/invites', async (req, res) => {
  const rows = await db
    .select()
    .from(s.invites)
    .where(
      and(
        eq(s.invites.workspaceId, req.user!.workspaceId),
        isNull(s.invites.usedAt),
        gt(s.invites.expiresAt, new Date()),
      ),
    )
    .orderBy(asc(s.invites.createdAt));
  res.json(rows.map(inviteView));
});
memberRoutes.post('/invites', async (req, res) => {
  const { role } = createInviteSchema.parse(req.body);
  const token = randomBytes(32).toString('base64url');
  const [row] = await db
    .insert(s.invites)
    .values({
      workspaceId: req.user!.workspaceId,
      tokenHash: hashToken(token),
      role,
      createdBy: req.user!.id,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
    })
    .returning();
  const created: CreatedInvite = { ...inviteView(row), link: `${config.origin}/invite/${token}` };
  res.status(201).json(created);
});
memberRoutes.delete('/invites/:id', async (req, res) => {
  const deleted = await db
    .delete(s.invites)
    .where(
      and(
        eq(s.invites.id, z.guid().parse(req.params.id)),
        eq(s.invites.workspaceId, req.user!.workspaceId),
        isNull(s.invites.usedAt),
      ),
    )
    .returning({ id: s.invites.id });
  if (!deleted.length) throw new NotFoundError('Invite not found');
  res.json({ ok: true });
});

/**
 * Mounted before `requireAuth` and the audit hook: the token is in the path, so these requests
 * must never be audited or logged. Used, expired, revoked and unknown invites all answer 404.
 */
export const publicInviteRoutes = Router();
const gone = () => new NotFoundError('This invite link is not valid; ask for a new one');
const openInvite = (tokenHash: string) =>
  and(
    eq(s.invites.tokenHash, tokenHash),
    isNull(s.invites.usedAt),
    gt(s.invites.expiresAt, dsql`now()`),
  );
const tokenHashOf = (req: express.Request) => {
  const token = z
    .string()
    .regex(/^[\w-]{43}$/)
    .safeParse(req.params.token);
  return token.success ? hashToken(token.data) : null;
};

publicInviteRoutes.get('/auth/invite/:token', async (req, res) => {
  const ip = req.ip || 'local';
  if (ipAttempts.blocked(ip)) return tooMany(res);
  const hash = tokenHashOf(req);
  const [row] = hash ? await db.select().from(s.invites).where(openInvite(hash)) : [];
  if (!row) {
    ipAttempts.fail(ip);
    throw gone();
  }
  res.json({ role: row.role });
});
publicInviteRoutes.post('/auth/invite/:token', async (req, res) => {
  const ip = req.ip || 'local';
  if (ipAttempts.blocked(ip)) return tooMany(res);
  const hash = tokenHashOf(req);
  if (!hash) {
    ipAttempts.fail(ip);
    throw gone();
  }
  const input = acceptInviteSchema.parse(req.body);
  const passwordHash = await hashPassword(input.password);
  const user = await db.transaction(async (tx) => {
    // The row lock makes a second accept of the same link wait, then find it used.
    const [invite] = await tx.select().from(s.invites).where(openInvite(hash)).for('update');
    if (!invite) {
      ipAttempts.fail(ip);
      throw gone();
    }
    const [taken] = await tx
      .select({ id: s.users.id })
      .from(s.users)
      .where(eq(s.users.username, input.username));
    if (taken) throw new ConflictError('That username is taken; choose another');
    const [row] = await tx
      .insert(s.users)
      .values({ username: input.username, passwordHash })
      .returning();
    await tx
      .insert(s.memberships)
      .values({ workspaceId: invite.workspaceId, userId: row.id, role: invite.role });
    await tx
      .update(s.invites)
      .set({ usedAt: dsql`now()` })
      .where(eq(s.invites.id, invite.id));
    return row;
  });
  await startSession(req, res, user);
});
