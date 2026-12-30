import { eq } from 'drizzle-orm';
import { namedKeys, nextTask, rankTasks, type CeoTask, type Runtime } from '@crewfloor/shared';
import { db, sql } from './db.js';
import { goalContext } from './ceo-goals.js';
import * as s from './schema.js';

/**
 * What the CEO may see: the agents that work in the message's project, names, roles, runtimes, ids, workflow names and triggers, active goals
 * with their progress (#156), and open tasks
 * with their key, status, labels and dependencies. Never run transcripts, connections,
 * credentials or instructions. Tasks whose key the message names come first (#136).
 */
export async function ceoContext(message = '', projectId: string | null = null) {
  const [departments, agents, workflows, projects, tasks, goals] = await Promise.all([
    sql`SELECT name FROM departments ORDER BY name`,
    sql`SELECT id, name, role, runtime FROM agents WHERE archived_at IS NULL AND role <> 'ceo'
      AND (${projectId}::uuid IS NULL OR cardinality(project_ids) = 0 OR ${projectId}::uuid = ANY(project_ids))
      ORDER BY name`,
    sql`SELECT id, name, trigger->>'status' AS status FROM workflows WHERE enabled AND single_agent_id IS NULL ORDER BY name`,
    sql`SELECT id, name FROM projects ORDER BY name`,
    openTasks(),
    goalContext(),
  ]);
  const list = (rows: readonly unknown[], line: (r: any) => string) =>
    rows.length ? rows.map((r) => `- ${line(r)}`).join('\n') : '- none';
  const keys = namedKeys(
    message,
    tasks.flatMap((t) => (t.key ? [t.key] : [])),
  );
  const named = tasks.filter((t) => t.key && keys.includes(t.key));
  const next = nextTask(tasks);
  const sections = [
    'Departments:\n' + list(departments, (d) => d.name),
    'Agents:\n' + list(agents, (a) => `${a.name} (role ${a.role}, ${a.runtime}) id ${a.id}`),
    'Workflows:\n' +
      list(workflows, (w) => `${w.name} id ${w.id}${w.status ? ` (starts on ${w.status})` : ''}`),
    'Projects:\n' + list(projects, (p) => `${p.name} id ${p.id}`),
  ];
  if (goals) sections.push(goals);
  if (named.length) sections.push('Tasks named in the message:\n' + list(named, taskLine));
  sections.push('Next task by the rule: ' + (next ? taskLine(next) : 'none'));
  sections.push('Open tasks:\n' + list(rankTasks(tasks).slice(0, TASK_LIMIT), taskLine));
  return sections.join('\n\n');
}

const TASK_LIMIT = 30;

const taskLine = (t: CeoTask) =>
  [
    `${t.key ? `${t.key} ` : ''}"${t.title}" task_id ${t.id}`,
    `status ${t.status}${t.busy ? ' (being worked on)' : ''}`,
    t.labels.length ? `labels ${t.labels.join(', ')}` : '',
    t.milestone !== null ? `milestone ${t.milestone}` : '',
    t.waitsOn.length ? `waits on ${t.waitsOn.join('; ')}` : '',
  ]
    .filter(Boolean)
    .join(', ');

/** Open tasks (newest 500) with what the next-task rule needs. */
export async function openTasks(): Promise<CeoTask[]> {
  return sql<CeoTask[]>`
    SELECT t.id, t.title, t.external_key AS key, t.status, t.labels, t.milestone,
      t.created_at AS "createdAt",
      ARRAY(SELECT CASE WHEN o.id IS NULL THEN d.depends_on_ref ELSE o.title END
        FROM task_dependencies d LEFT JOIN tasks o ON o.id = d.depends_on_task_id
        WHERE d.task_id = t.id AND (o.id IS NULL OR o.status <> 'done') ORDER BY 1) AS "waitsOn",
      (SELECT count(*)::int FROM task_dependencies d JOIN tasks w ON w.id = d.task_id
        WHERE d.depends_on_task_id = t.id AND w.status <> 'done' AND w.archived_at IS NULL) AS blocks,
      (EXISTS (SELECT 1 FROM workflow_instances i WHERE i.task_id = t.id
          AND i.status IN ('running','waiting','escalated'))
        OR EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id
          AND r.status IN ('queued','dispatching','running','waiting_approval'))) AS busy
    FROM tasks t WHERE t.status <> 'done' AND t.archived_at IS NULL
    ORDER BY t.created_at DESC LIMIT 500`;
}

const CHAT_RULES = [
  'You are in a chat with the user. The office as it is now is below; the user does not see this text.',
  '- When the user wants work done, or changes a plan that waits, call propose_plan once with the whole plan. A new plan replaces the one that still waits in this chat.',
  '- When the user only asks something, answer without a plan.',
  '- Name an agent by its id from the list. When none fits the work, choose the closest and say so; never make up a role.',
  '- The confirm card of a plan is right under your reply in this chat and in Approvals in the side panel. The user confirms it, or changes the agent, there. Never send the user to a plan id.',
].join('\n');

/**
 * What a chat message to the CEO carries besides its text; nothing for any other agent. The context
 * goes in front of the prompt at launch and never into the chat. A session that already holds the
 * same context does not get it again.
 */
export async function ceoChatInput(
  chat: { id: string; agentId: string; projectId: string },
  message: string,
  runtime: Runtime,
) {
  const [agent] = await db
    .select({ role: s.agents.role })
    .from(s.agents)
    .where(eq(s.agents.id, chat.agentId));
  if (agent?.role !== 'ceo') return {};
  const [project] = await db
    .select({ name: s.projects.name })
    .from(s.projects)
    .where(eq(s.projects.id, chat.projectId));
  const context = [
    CHAT_RULES,
    `This chat's project: ${project?.name} id ${chat.projectId}`,
    await ceoContext(message, chat.projectId),
  ].join('\n\n');
  // OpenRouter replays the chat's messages, which never hold the context.
  const [last] =
    runtime === 'openrouter'
      ? []
      : await sql`SELECT input->>'ceoContext' AS context FROM runs
          WHERE conversation_id=${chat.id} AND session_id IS NOT NULL AND input ? 'ceoContext'
          ORDER BY created_at DESC LIMIT 1`;
  return { ceoMessage: message, ...(last?.context === context ? {} : { ceoContext: context }) };
}
