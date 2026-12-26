import { eq, inArray } from 'drizzle-orm';
import { hireSchema, saveTemplateSchema, templateDataSchema } from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { getAgent, insertAgent, listAgents, lockAgents } from './agents.js';

export async function departmentNamed(tx: Tx, name: string) {
  await tx.insert(s.departments).values({ name }).onConflictDoNothing();
  const [row] = await tx
    .select({ id: s.departments.id })
    .from(s.departments)
    .where(eq(s.departments.name, name));
  return row.id;
}

/**
 * Hires a template or a department pack in one transaction: the department (when named) and
 * every agent are created, or nothing is. Errors propagate to `errorHandler` after the rollback.
 */
export async function hireAgents(raw: unknown) {
  const hire = hireSchema.parse(raw);
  const ids = await db.transaction(async (tx) => {
    await lockAgents(tx);
    const departmentId = hire.department ? await departmentNamed(tx, hire.department) : null;
    const ids: string[] = [];
    for (const agent of hire.agents)
      ids.push(await insertAgent(tx, departmentId ? { ...agent, departmentId } : agent));
    return ids;
  });
  // One transaction gives every row the same created_at, so restore the request order here.
  const rows = await listAgents(inArray(s.agents.id, ids));
  return ids.map((id) => rows.find((row) => row.id === id)!);
}

/** Stores the agent's current settings without its name; a taken template name is a 409. */
export async function saveTemplate(raw: unknown) {
  const { agentId, name, description } = saveTemplateSchema.parse(raw);
  const data = templateDataSchema.parse(await getAgent(agentId));
  const [row] = await db.insert(s.agentTemplates).values({ name, description, data }).returning();
  return row;
}
