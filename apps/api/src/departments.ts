import { ConflictError } from './errors.js';
import { NotFoundError } from './agents.js';
import { sql } from './db.js';

/**
 * Deletes a department nothing active refers to. Refused (409) while working agents or a budget
 * still point at it; retired agents keep their history and simply lose the department. The kill
 * switch drops its id under the same locks the switch takes, and MCP/plugin grants cascade.
 */
export async function deleteDepartment(id: string) {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(765433)`;
    await tx`SELECT pg_advisory_xact_lock(765432)`;
    const [row] = await tx`SELECT id FROM departments WHERE id=${id} FOR UPDATE`;
    if (!row) throw new NotFoundError('Department not found');
    const [{ agents }] = await tx`SELECT count(*)::int AS agents FROM agents
      WHERE department_id=${id} AND archived_at IS NULL`;
    if (agents)
      throw new ConflictError(
        `Move its ${agents} agent${agents === 1 ? '' : 's'} to another department first`,
      );
    const [{ budgets }] = await tx`SELECT count(*)::int AS budgets FROM budgets
      WHERE scope='department' AND scope_id=${id}`;
    if (budgets) throw new ConflictError('Delete the department budget first');
    await tx`UPDATE agents SET department_id=NULL WHERE department_id=${id}`;
    await tx`UPDATE settings SET value = jsonb_set(value, '{departments}',
        coalesce((SELECT jsonb_agg(d) FROM jsonb_array_elements(value->'departments') d
          WHERE d <> to_jsonb(${id}::text)), '[]'::jsonb))
      WHERE key='killSwitch' AND value ? 'departments'`;
    await tx`DELETE FROM departments WHERE id=${id}`;
    return { ok: true };
  });
}
