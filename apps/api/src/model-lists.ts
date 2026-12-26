import { and, eq, gt, or } from 'drizzle-orm';
import {
  MODEL_CATALOG_TTL_MS,
  modelsListCommandSchema,
  PRICE_LIST_KEY,
  type ModelsListCommand,
} from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';
import { runnerOnline } from './service.js';

/** Asking the runner for provider lists (#103) and the public price list (#204): `models.list`. */

// A failed refresh is not retried on every open: at most once per this interval.
export const RETRY_AFTER_ERROR_MS = 5 * 60 * 1000;
// An accepted command older than this is taken as lost (runner restarted mid-list).
const IN_FLIGHT_MS = 2 * 60 * 1000;

/** Whether a list should be loaded: none yet or older than a day, and no recent failure. */
export function due(
  row: { fetchedAt: Date | null; checkedAt: Date | null } | undefined,
  now = Date.now(),
) {
  if (row?.checkedAt && now - row.checkedAt.getTime() < RETRY_AFTER_ERROR_MS) return false;
  return !row?.fetchedAt || now - row.fetchedAt.getTime() > MODEL_CATALOG_TTL_MS;
}

export async function pendingKeys() {
  const rows = await db
    .select({ payload: s.commands.payload })
    .from(s.commands)
    .where(
      and(
        eq(s.commands.type, 'models.list'),
        or(
          eq(s.commands.status, 'pending'),
          and(
            eq(s.commands.status, 'accepted'),
            gt(s.commands.createdAt, new Date(Date.now() - IN_FLIGHT_MS)),
          ),
        ),
      ),
    );
  return new Set(rows.map((r) => (r.payload as { key?: string }).key));
}

export async function runnerIsOnline() {
  const [health] = await db.select().from(s.settings).where(eq(s.settings.key, 'runner'));
  return runnerOnline(health?.value as { lastSeen?: string } | undefined);
}

/** Queues one `models.list`; the partial unique index (migration 0066) drops a duplicate. */
export async function enqueueList(
  // The stored connection kind is plain text; the schema checks it.
  command: Pick<ModelsListCommand, 'key' | 'source'> & { connection: object | null },
  runnerId: string | null = null,
) {
  await db
    .insert(s.commands)
    .values({ type: 'models.list', payload: modelsListCommandSchema.parse(command), runnerId })
    .onConflictDoNothing();
}

/** Asks for the public price list; the request holds nothing about the workspace. */
export const enqueuePriceList = () =>
  enqueueList({ key: PRICE_LIST_KEY, source: 'models_dev', connection: null });
