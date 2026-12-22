// Browser-test fixture (#51): stores a CEO plan through the API's own storePlan, as a CEO run's
// `propose_plan` call would. Run with tsx; argv[2] is the plan as JSON, stdout the stored row.
import { storeGoalPlan } from '../../apps/api/src/ceo-goals';
import { storePlan } from '../../apps/api/src/ceo-plans';
import { closeDatabase } from '../../apps/api/src/db';

try {
  const plan = JSON.parse(process.argv[2]);
  process.stdout.write(JSON.stringify(await (plan.goal ? storeGoalPlan : storePlan)(plan)));
} finally {
  await closeDatabase();
}
