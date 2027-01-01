// Taken verbatim from classic/manager.tsx: busy, ended, label, short, relative, localTaskStatus.
export const busy = (s: string) => ['running', 'dispatching', 'waiting_approval'].includes(s);
export const ended = (s: string) => ['completed', 'failed', 'cancelled', 'interrupted'].includes(s);
export const localTaskStatus = (status: string) =>
  status === 'waiting_approval' || status === 'failed' || status === 'interrupted'
    ? 'blocked'
    : status === 'idle'
      ? 'review'
      : 'in_progress';
export const label = (s: string) =>
  ({
    waiting_approval: 'Needs approval',
    in_progress: 'In progress',
    review: 'Ready for review',
    dispatching: 'Starting',
    new: 'New',
  })[s] || s?.replaceAll('_', ' ');
export const short = (id: string) => id?.slice(0, 8);
/** Permission category names, shared by the agent editor, approval cards and Activity. */
export const permissionLabels: Record<string, string> = {
  read: 'Read files',
  write: 'Write files',
  bash: 'Run commands',
  push: 'Push branch',
  merge: 'Merge PR',
  external: 'External action',
};
export const categoryNames = (categories: string[]) =>
  categories.map((c) => permissionLabels[c] ?? c).join(', ');
/** USD with cents, as every cost and budget figure shows it. */
export const usd = (x: number) => `$${x.toFixed(2)}`;
export function relative(value: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  return m < 1
    ? 'Just now'
    : m < 60
      ? `${m}m ago`
      : m < 1440
        ? `${Math.floor(m / 60)}h ago`
        : `${Math.floor(m / 1440)}d ago`;
}
/** The host runner counts as online while its last heartbeat is under 20 s old. */
export const runnerOnline = (runner: { lastSeen: string } | undefined, now: number) =>
  !!runner && now - new Date(runner.lastSeen).getTime() < 20000;
/**
 * A connection's status from the runner's last report; only an explicit `false` is missing. A sealed
 * key needs re-entering once the runner reports another key id (key lost or rotated, #219).
 */
export function connectionState(
  connection: { kind: string; credentialRef: string | null; keyId?: string | null },
  runner: { connections?: Record<string, boolean>; sealKey?: { keyId: string } } | undefined,
): 'local' | 'configured' | 'missing' | 'rekey' | 'unknown' {
  if (connection.kind.endsWith('_local_login')) return 'local';
  if (connection.keyId) {
    if (!runner?.sealKey) return 'unknown';
    return runner.sealKey.keyId === connection.keyId ? 'configured' : 'rekey';
  }
  const reported = connection.credentialRef
    ? runner?.connections?.[connection.credentialRef]
    : undefined;
  return reported === true ? 'configured' : reported === false ? 'missing' : 'unknown';
}
/** Department colour token by name (tokens.css `--dept-*`), grey for unknown departments. */
export const departmentColor = (name: string) =>
  `var(--dept-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}, var(--dept-shared))`;
export { formatDate } from '../../../lib/format-date';
