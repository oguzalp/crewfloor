import { Router } from 'express';
import {
  applyKillSwitchAction,
  killSwitchActionSchema,
  killSwitchSchema,
  redact,
  type KillSwitch,
  type KillSwitchAction,
} from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { cancelRun } from './service.js';

export const killSwitchRoutes = Router();

const ACTIVE = ['queued', 'dispatching', 'running', 'waiting_approval'];

/** Stores the new paused set. Takes the tick and dispatch locks so neither acts on the old state. */
async function saveState(action: KillSwitchAction): Promise<KillSwitch> {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(765433)`;
    await tx`SELECT pg_advisory_xact_lock(765432)`;
    if (action.scope !== 'all') {
      const [target] =
        action.scope === 'agent'
          ? await tx`SELECT id FROM agents WHERE id=${action.id}`
          : await tx`SELECT id FROM departments WHERE id=${action.id}`;
      if (!target) throw new NotFoundError(`This ${action.scope} was not found`);
    }
    await tx`INSERT INTO settings(key,value) VALUES('killSwitch',${tx.json({})}) ON CONFLICT DO NOTHING`;
    // Row lock serialises concurrent toggles so none loses an update.
    const [row] = await tx`SELECT value FROM settings WHERE key='killSwitch' FOR UPDATE`;
    const state = applyKillSwitchAction(killSwitchSchema.parse(row.value), action);
    await tx`UPDATE settings SET value=${tx.json(state)} WHERE key='killSwitch'`;
    return state;
  });
}

async function runsInScope(action: KillSwitchAction): Promise<string[]> {
  const rows =
    action.scope === 'all'
      ? await sql`SELECT id FROM runs WHERE status IN ${sql(ACTIVE)} ORDER BY created_at`
      : action.scope === 'agent'
        ? await sql`SELECT id FROM runs WHERE status IN ${sql(ACTIVE)} AND agent_id=${action.id} ORDER BY created_at`
        : await sql`SELECT id FROM runs WHERE status IN ${sql(ACTIVE)} AND agent_id IN (SELECT id FROM agents WHERE department_id=${action.id}) ORDER BY created_at`;
  return rows.map((r) => r.id as string);
}

/** Pause, stop or resume a scope. Stop cancels after the pause commits, one transaction per run. */
export async function applyKillSwitch(action: KillSwitchAction) {
  const state = await saveState(action);
  let cancelled = 0;
  let signalled = 0;
  const failed: { runId: string; error: string }[] = [];
  if (action.action === 'stop')
    for (const runId of await runsInScope(action)) {
      // One bad run must not keep the rest running.
      try {
        const outcome = await cancelRun(runId);
        if (outcome === 'cancelled') cancelled++;
        if (outcome === 'signalled') signalled++;
      } catch (e) {
        failed.push({ runId, error: redact(e instanceof Error ? e.message : String(e)) });
      }
    }
  return { state, cancelled, signalled, failed };
}

killSwitchRoutes.post('/kill-switch', async (req, res) => {
  res.json(await applyKillSwitch(killSwitchActionSchema.parse(req.body)));
});
