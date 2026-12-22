import { sql as dsql } from 'drizzle-orm';
import type { Tx } from './db.js';

/** A project-start run that ended without a plan leaves a card that says so and can be retried. */
export async function noteStartWithoutPlan(tx: Tx, runId: string) {
  await tx.execute(dsql`INSERT INTO ceo_plans(run_id,source,project_id,message,tasks,status,reason,goal_id,questions)
    SELECT r.id, 'ceo', r.project_id, coalesce(r.input->>'ceoMessage',''), '[]', 'blocked',
      CASE WHEN r.status='cancelled' THEN 'its run was cancelled'
        ELSE left(coalesce(r.error, 'its run ended without a plan; open the run in Runs to see why'), 1000) END,
      (SELECT id FROM goals WHERE id=(r.input->>'ceoGoalId')::uuid),
      coalesce(r.input->'ceoAnswers','[]')
    FROM runs r WHERE r.id=${runId} AND r.input ? 'ceoGoalId'
    ON CONFLICT (run_id) DO NOTHING`);
}
