// The external MCP tools (#177). @modelcontextprotocol/server 2.x builds tools/list JSON Schema
// from these zod schemas. Kept out of the package index so web and runner never load it.
import { z } from 'zod';
import type { ApiTokenScope } from './api-tokens';
import { taskStatusSchema } from './task-sources';

const id = z.guid();
const optionalText = (max: number) => z.string().trim().min(1).max(max).optional();
const requestId = id.describe(
  'A new UUID for this action. Repeat it to retry safely: the first result comes back, nothing new is made.',
);
const title = z.string().trim().min(1).max(200);

export const externalToolArgs = {
  list_projects: z.object({}),
  list_agents: z.object({ role: optionalText(80), department: optionalText(80) }),
  list_tasks: z.object({
    status: z.enum(taskStatusSchema.options).optional(),
    query: optionalText(200),
    goal_id: id.optional(),
    source_id: id.optional(),
    parent_task_id: id.optional(),
    limit: z.number().int().min(1).max(50).default(20),
    cursor: id.optional().describe('The next_cursor of the previous page'),
  }),
  get_task: z.object({ task_id: id }),
  get_run: z.object({ run_id: id }),
  list_workflows: z.object({}),
  list_goals: z.object({}),
  list_approvals: z.object({}),
  create_task: z.object({
    title,
    description: z.string().max(30000).optional(),
    goal_id: id.optional(),
    parent_task_id: id.optional(),
    depends_on: z.array(id).max(50).default([]).describe('Ids of tasks this one waits for'),
    request_id: requestId,
  }),
  update_task: z.object({
    task_id: id,
    status: z.enum(taskStatusSchema.options).optional(),
    title: title.optional(),
    description: z.string().max(30000).optional(),
    // #94: the whole label list; sent back to the task's tracker like a board edit.
    labels: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
    goal_id: id.nullable().optional(),
  }),
  comment_task: z.object({
    task_id: id,
    text: z.string().trim().min(1).max(4000),
    request_id: requestId,
  }),
  start_task: z.object({
    task_id: id,
    agent_or_role: z.string().trim().min(1).max(80).describe('An agent id or name, or a role'),
    project_id: id.optional().describe('Required when there is more than one project'),
    prompt: optionalText(60000).describe('Defaults to the task title and description'),
    request_id: requestId.describe('A new UUID; it becomes the run id. Repeat it to retry safely.'),
  }),
  start_workflow: z.object({ workflow_id: id, task_id: id, request_id: requestId }),
  cancel_run: z.object({ run_id: id }),
  decide_approval: z.object({ approval_id: id, decision: z.enum(['allow', 'deny']) }),
} as const;
export type ExternalToolName = keyof typeof externalToolArgs;
export type ExternalToolArgs<T extends ExternalToolName> = z.output<(typeof externalToolArgs)[T]>;

/** The scope each tool needs; tools/list shows only those a token's scopes allow. */
export const externalToolScopes: Record<ExternalToolName, ApiTokenScope> = {
  list_projects: 'read',
  list_agents: 'read',
  list_tasks: 'read',
  get_task: 'read',
  get_run: 'read',
  list_workflows: 'read',
  list_goals: 'read',
  list_approvals: 'read',
  create_task: 'tasks:write',
  update_task: 'tasks:write',
  comment_task: 'tasks:write',
  start_task: 'runs:write',
  start_workflow: 'runs:write',
  cancel_run: 'runs:write',
  decide_approval: 'approvals:decide',
};

export const allowedExternalTools = (scopes: readonly string[]) =>
  (Object.keys(externalToolScopes) as ExternalToolName[]).filter((tool) =>
    scopes.includes(externalToolScopes[tool]),
  );
