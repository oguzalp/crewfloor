import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { WORK_PROMPT } from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { lockWorkflows } from './workflow-steps.js';

const NAME_MAX = 100;

/**
 * #222: the one-step workflow behind "One agent": made the first time, used again after that, also
 * when it was turned off or archived since. Its finished tasks end in review (`endStatus`).
 */
export async function singleAgentWorkflow(tx: TransactionSql, projectId: string, agentId: string) {
  await lockWorkflows(tx);
  const [agent] = await tx`SELECT name FROM agents WHERE id=${agentId} AND archived_at IS NULL`;
  if (!agent) throw new NotFoundError('Agent not found');
  const [project] = await tx`SELECT name FROM projects WHERE id=${projectId}`;
  if (!project) throw new NotFoundError('Project not found');
  const [known] = await tx<{ id: string }[]>`UPDATE workflows
    SET enabled=true, archived_at=NULL, updated_at=now()
    WHERE project_id=${projectId} AND single_agent_id=${agentId} RETURNING id`;
  if (known) return known.id;
  // Workflow names are unique; an edited one keeps its name, and agents may share theirs.
  const wanted = `${agent.name} alone (${project.name})`.slice(0, NAME_MAX);
  const [taken] = await tx`SELECT 1 FROM workflows WHERE name=${wanted}`;
  const suffix = ` ${randomUUID().slice(0, 8)}`;
  const name = taken ? wanted.slice(0, NAME_MAX - suffix.length) + suffix : wanted;
  const [workflow] = await tx<{ id: string }[]>`
    INSERT INTO workflows(name,project_id,enabled,single_agent_id)
    VALUES(${name},${projectId},true,${agentId}) RETURNING id`;
  await tx`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition)
    VALUES(${workflow.id},0,'Work','agent',${agentId},${WORK_PROMPT},
      ${tx.json({ on_complete: { end: true } })})`;
  return workflow.id;
}
