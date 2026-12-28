import path from 'node:path';
import { heldBy, killSwitchSchema } from '@crewfloor/shared';
import type { ExternalToolArgs } from '@crewfloor/shared/external-mcp';
import { sql } from '../../db.js';
import { listGoals } from '../../goals.js';

const OPEN = ['queued', 'dispatching', 'running', 'waiting_approval'];

export async function listProjects() {
  const rows = await sql<{ id: string; name: string; path: string; mergePolicy: string }[]>`
    SELECT id, name, path, merge_policy AS "mergePolicy" FROM projects ORDER BY name`;
  // The full path stays on this machine; a basename is enough to pick a project.
  return rows.map(({ path: p, mergePolicy, ...x }) => ({
    ...x,
    folder: path.basename(p),
    merge_policy: mergePolicy,
  }));
}

export async function listAgents({ role, department }: ExternalToolArgs<'list_agents'>) {
  const [switchRow] = await sql`SELECT value FROM settings WHERE key='killSwitch'`;
  const killSwitch = killSwitchSchema.parse(switchRow?.value ?? {});
  const rows = await sql<
    {
      id: string;
      name: string;
      role: string;
      departmentId: string | null;
      department: string | null;
      runtime: string;
      model: string;
      openRuns: number;
    }[]
  >`SELECT a.id, a.name, a.role, a.department_id AS "departmentId", d.name AS department,
      a.runtime, a.model, count(r.id) FILTER (WHERE r.status IN ${sql(OPEN)})::int AS "openRuns"
    FROM agents a LEFT JOIN departments d ON d.id = a.department_id
      LEFT JOIN runs r ON r.agent_id = a.id
    WHERE a.archived_at IS NULL
      ${role ? sql`AND a.role = ${role}` : sql``}
      ${department ? sql`AND d.name = ${department}` : sql``}
    GROUP BY a.id, d.name ORDER BY a.name`;
  return rows.map(({ departmentId, openRuns, ...agent }) => ({
    ...agent,
    state: heldBy(killSwitch, { agentId: agent.id, departmentId })
      ? 'paused'
      : openRuns > 0
        ? 'busy'
        : 'idle',
    open_runs: openRuns,
  }));
}

export const listWorkflows = () =>
  sql`SELECT id, name, project_id, trigger FROM workflows WHERE enabled AND single_agent_id IS NULL ORDER BY name`;

export async function listActiveGoals() {
  const goals = await listGoals();
  return goals
    .filter((g) => g.status === 'active')
    .map((g) => ({
      id: g.id,
      title: g.title,
      project_id: g.projectId,
      target_date: g.targetDate,
      tasks: g.taskCount,
      done: g.doneCount,
    }));
}

export const listPendingApprovals = () =>
  sql`SELECT ap.id, coalesce(ap.request->>'title', ap.request->>'toolName', 'Request') AS title,
      ap.request->>'kind' AS kind, ap.run_id, a.name AS agent, ap.created_at
    FROM approvals ap JOIN runs r ON r.id = ap.run_id LEFT JOIN agents a ON a.id = r.agent_id
    WHERE ap.decision IS NULL ORDER BY ap.created_at`;
