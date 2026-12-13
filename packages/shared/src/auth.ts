import { z } from 'zod';

/** The one local account (#135). Stored lower-case. */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,64}$/, 'Use 3–64 letters, digits, dots, dashes or underscores');
/** Length only, no composition rules (OWASP / NIST 800-63B). */
export const passwordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(256, 'Use at most 256 characters');

/** Why a password may not be used for this username, or null. */
export function passwordProblem(username: string, password: string) {
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success) return parsed.error.issues[0].message;
  if (password.trim().toLowerCase() === username.trim().toLowerCase())
    return 'Choose a password that is not your username';
  return null;
}

const withPolicy = <T extends { username: string; password: string }>(x: T, c: z.RefinementCtx) => {
  const problem = passwordProblem(x.username, x.password);
  if (problem) c.addIssue({ code: 'custom', path: ['password'], message: problem });
};

export const setupSchema = z
  .object({ appToken: z.string().max(1000), username: usernameSchema, password: z.string() })
  .strict()
  .superRefine(withPolicy);
export const loginSchema = z
  .object({ username: z.string().trim().toLowerCase().max(256), password: z.string().max(256) })
  .strict();
export const changePasswordSchema = z
  .object({ currentPassword: z.string().max(256), newPassword: z.string() })
  .strict();

/** A member's role in the workspace (#66); the order is the rank, lowest first. */
export const roles = ['viewer', 'member', 'admin', 'owner'] as const;
export const roleSchema = z.enum(roles);
export type Role = z.infer<typeof roleSchema>;
export const roleRank = (role: Role) => roles.indexOf(role);

export interface AuthUser {
  id: string;
  username: string;
  role: Role;
  workspaceId: string;
}
export interface AuthStatus {
  setupRequired: boolean;
  user?: AuthUser;
  /** A public read-only demo: visitors are signed in as a shared viewer, and the data is fictional. */
  demo?: boolean;
}
/** A signed-in browser as `GET /auth/sessions` lists it; `id` is the token's hash, never the token. */
export interface AuthSession {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string | null;
  current: boolean;
}

/** One successful write by a signed-in user, as `GET /audit` lists it. Never a request body. */
export interface AuditEntry {
  id: number;
  userId: string | null;
  username: string;
  /** The personal API token the write was made with (#83); null for the browser session. */
  apiToken: { id: string; name: string } | null;
  method: string;
  path: string;
  status: number;
  createdAt: string;
}
/** `GET /audit`: newest first; `before` is the `id` of the oldest entry already shown. */
export const auditQuerySchema = z
  .object({
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();

/** A member of the workspace, as `GET /members` lists them (#66). */
export interface Member {
  id: string;
  username: string;
  role: Role;
  createdAt: string;
}
export const memberRoleSchema = z.object({ role: roleSchema }).strict();
/** An invite never makes an owner; promote a member afterwards instead. */
export const inviteRoleSchema = z.enum(['viewer', 'member', 'admin']);
export const createInviteSchema = z.object({ role: inviteRoleSchema }).strict();
/** An open invite as `GET /invites` lists it; the token is never listed. */
export interface Invite {
  id: string;
  role: Role;
  createdAt: string;
  expiresAt: string;
}
/** `POST /invites`: the link carries the raw token and is shown once. */
export interface CreatedInvite extends Invite {
  link: string;
}
export const acceptInviteSchema = z
  .object({ username: usernameSchema, password: z.string() })
  .strict()
  .superRefine(withPolicy);
