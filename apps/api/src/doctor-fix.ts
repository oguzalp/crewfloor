import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  doctorFindingRefSchema,
  doctorFixPatch,
  doctorSettingsSchema,
  fixBefore,
  fixBeforeSchema,
  isFinding,
  undoPatch,
  type DoctorFix,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { getAgent, lockAgents, NotFoundError, updateAgent } from './agents.js';
import { ConflictError } from './errors.js';
import { doctorReport } from './doctor.js';

// Fix and Undo write one `doctor` event each; Activity shows it and Undo reads `before` from it.
const fixEventSchema = z.object({
  action: z.literal('fix'),
  agentId: z.guid(),
  agentName: z.string(),
  title: z.string(),
  before: fixBeforeSchema,
  updatedAt: z.string(),
});

async function fixTargetId(fix: DoctorFix) {
  if (fix.kind === 'remove-mcp-grant') {
    const where = eq(s.mcpServers.name, fix.server);
    const [row] = await db.select({ id: s.mcpServers.id }).from(s.mcpServers).where(where);
    return row?.id;
  }
  if (fix.kind === 'unassign-skill') {
    const [row] = await db
      .select({ id: s.skills.id })
      .from(s.skills)
      .where(eq(s.skills.slug, fix.slug));
    return row?.id;
  }
}

const writeEvent = (tx: Tx, id: string, data: Record<string, unknown>) =>
  tx
    .insert(s.events)
    .values({ id, runId: null, sourceId: `doctor:${id}`, sequence: 0, type: 'doctor', data });

/**
 * Re-runs the doctor for the agent and applies the named finding's fix through `updateAgent`, so
 * it gets the editor's validation. Refused (409) when the agent changed after the doctor read it.
 */
export async function applyDoctorFix(raw: unknown) {
  const ref = doctorFindingRefSchema.parse(raw);
  const agent = await getAgent(ref.agentId);
  const { findings } = await doctorReport(ref.agentId);
  const finding = findings.find((f) => isFinding(ref, f));
  if (!finding) throw new NotFoundError('This finding is gone; run the doctor again');
  const patch = doctorFixPatch(finding.fix, agent, await fixTargetId(finding.fix));
  const before = fixBefore(patch, agent);
  const activityId = randomUUID();
  await updateAgent(ref.agentId, patch, async (tx, current, updatedAt) => {
    if (current.updatedAt.getTime() !== agent.updatedAt.getTime())
      throw new ConflictError('The agent changed; run the doctor again');
    await writeEvent(tx, activityId, {
      action: 'fix',
      ruleId: ref.ruleId,
      target: ref.target ?? null,
      agentId: agent.id,
      agentName: agent.name,
      title: finding.title,
      before,
      updatedAt: updatedAt.toISOString(),
    });
  });
  return { activityId };
}

/** Restores what a fix replaced; refused (409) when the agent changed since the fix. */
export async function undoDoctorFix(raw: unknown) {
  const { activityId } = z.object({ activityId: z.guid() }).strict().parse(raw);
  const [event] = await db
    .select({ data: s.events.data })
    .from(s.events)
    .where(and(eq(s.events.id, activityId), eq(s.events.type, 'doctor')));
  const fix = fixEventSchema.safeParse(event?.data);
  if (!fix.success) throw new NotFoundError('Fix not found');
  const { agentId, agentName, title, before, updatedAt } = fix.data;
  const agent = await getAgent(agentId);
  const changed = () =>
    new ConflictError('The agent changed after this fix; Undo would overwrite that change');
  if (agent.updatedAt.toISOString() !== updatedAt) throw changed();
  const undoId = randomUUID();
  await updateAgent(agentId, undoPatch(before, agent), async (tx, current) => {
    if (current.updatedAt.toISOString() !== updatedAt) throw changed();
    await writeEvent(tx, undoId, { action: 'undo', fixId: activityId, agentId, agentName, title });
  });
  return { activityId: undoId };
}

/** Hides a finding until its agent's configuration changes (`settings.doctor.dismissed`). */
export async function dismissFinding(raw: unknown) {
  const ref = doctorFindingRefSchema.parse(raw);
  const agent = await getAgent(ref.agentId);
  const entry = { ...ref, updatedAt: agent.updatedAt.toISOString() };
  await db.transaction(async (tx) => {
    // The agent lock also serializes this read-modify-write of the settings row.
    await lockAgents(tx);
    const [row] = await tx.select().from(s.settings).where(eq(s.settings.key, 'doctor'));
    // Written back raw, so unset thresholds keep following the defaults.
    const stored = z.record(z.string(), z.unknown()).parse(row?.value ?? {});
    // shortcut: entries of agents changed or archived since stay stored; prune if the list grows.
    const dismissed = doctorSettingsSchema
      .parse(stored)
      .dismissed.filter(
        (d) => !(d.ruleId === ref.ruleId && d.agentId === ref.agentId && d.target === ref.target),
      );
    const value = { ...stored, dismissed: [...dismissed, entry] };
    await tx
      .insert(s.settings)
      .values({ key: 'doctor', value })
      .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  });
  return entry;
}
