import { and, eq, gt, inArray, sql as dsql } from 'drizzle-orm';
import { db, type Tx } from './db.js';
import * as s from './schema.js';

/**
 * #100: provider plan limits (Claude's 5-hour window, Codex usage limits). A limit belongs to a
 * sign-in, not to a run: every run on the same sign-in or connection shares it. Local sign-ins
 * (and runs without an agent, which use the host's sign-in) share one key per provider; key-based
 * connections get their own. Another machine than the default runner has a sign-in of its own (#272).
 */
const LOCAL_KINDS = ['claude_local_login', 'codex_local_login'];
// When the provider gives no reset time, work waits this long and tries again.
export const FALLBACK_WAIT_MS = 60 * 60 * 1000;

type Owner = {
  provider: string;
  connectionId: string | null;
  kind: string | null;
  name: string | null;
  // Set for a runner that is not the default.
  runner?: { id: string; name: string } | null;
};
export function limitKey(o: Owner) {
  if (!o.connectionId || LOCAL_KINDS.includes(o.kind ?? ''))
    return {
      key: `${o.provider}:local${o.runner ? `:${o.runner.id}` : ''}`,
      label: `${o.provider === 'codex' ? 'Codex' : 'Claude'} sign-in on ${o.runner ? `runner "${o.runner.name}"` : 'the runner host'}`,
    };
  return { key: `connection:${o.connectionId}`, label: o.name ?? 'Connection' };
}

const owners = (tx: Tx) =>
  tx
    .select({
      runId: s.runs.id,
      provider: s.runs.provider,
      connectionId: s.connections.id,
      kind: s.connections.kind,
      name: s.connections.name,
      runner: { id: s.runners.id, name: s.runners.name },
    })
    .from(s.runs)
    .innerJoin(s.projects, eq(s.projects.id, s.runs.projectId))
    .leftJoin(s.runners, and(eq(s.runners.id, s.projects.runnerId), eq(s.runners.isDefault, false)))
    .leftJoin(s.agents, eq(s.agents.id, s.runs.agentId))
    .leftJoin(s.connections, eq(s.connections.id, s.agents.connectionId));

async function ownerOf(tx: Tx, runId: string) {
  const [o] = await owners(tx).where(eq(s.runs.id, runId));
  return o ? { provider: o.provider, ...limitKey(o) } : null;
}

const iso = (v: unknown) =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v) : null;

/** A `rate_limit` event: keeps the latest status, window, utilization and reset per sign-in. */
export async function recordRateLimit(tx: Tx, runId: string, data: Record<string, unknown>) {
  const owner = await ownerOf(tx, runId);
  if (!owner) return;
  const values = {
    key: owner.key,
    provider: owner.provider,
    label: owner.label,
    status: typeof data.status === 'string' ? data.status : null,
    window: typeof data.window === 'string' ? data.window : null,
    utilization: typeof data.utilization === 'number' ? data.utilization : null,
    resetsAt: iso(data.resetsAt),
    updatedAt: new Date(),
  };
  const { key: _key, ...set } = values;
  await tx.insert(s.providerLimits).values(values).onConflictDoUpdate({
    target: s.providerLimits.key,
    set,
  });
}

/**
 * A run the provider refused at its limit: the run keeps when the limit resets, and new runs on
 * the same sign-in wait until then. Returns the reset time.
 */
export async function holdForLimit(tx: Tx, runId: string, resetsAt: unknown, now = new Date()) {
  const reported = iso(resetsAt);
  const until = reported && reported > now ? reported : new Date(now.getTime() + FALLBACK_WAIT_MS);
  await tx.update(s.runs).set({ limitedUntil: until }).where(eq(s.runs.id, runId));
  const owner = await ownerOf(tx, runId);
  if (!owner) return until;
  await tx
    .insert(s.providerLimits)
    .values({
      key: owner.key,
      provider: owner.provider,
      label: owner.label,
      status: 'rejected',
      resetsAt: until,
      limitedUntil: until,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: s.providerLimits.key,
      set: {
        status: 'rejected',
        resetsAt: until,
        limitedUntil: dsql`GREATEST(${s.providerLimits.limitedUntil}, ${until.toISOString()}::timestamptz)`,
        updatedAt: now,
      },
    });
  return until;
}

/** Queued runs whose sign-in is still at its limit, with the time each may start. */
export async function heldRuns(tx: Tx, runIds: string[], now = new Date()) {
  const held = new Map<string, Date>();
  if (!runIds.length) return held;
  const limits = new Map(
    (
      await tx
        .select({ key: s.providerLimits.key, until: s.providerLimits.limitedUntil })
        .from(s.providerLimits)
        .where(gt(s.providerLimits.limitedUntil, now))
    ).map((x) => [x.key, x.until!]),
  );
  if (!limits.size) return held;
  for (const o of await owners(tx).where(inArray(s.runs.id, runIds))) {
    const until = limits.get(limitKey(o).key);
    if (until) held.set(o.runId, until);
  }
  return held;
}

/** Settings and the batch strip: the latest usage per sign-in, newest first. */
export const listProviderLimits = () =>
  db
    .select()
    .from(s.providerLimits)
    .orderBy(dsql`${s.providerLimits.updatedAt} DESC`);
