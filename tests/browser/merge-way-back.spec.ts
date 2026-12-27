import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { choose } from './select';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');

// #178: set the way back, name a review bot, and send a pull request back from its card.
test('sends a pull request back from the merge step', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const [project, workflow, run, instance] = Array.from({ length: 4 }, () => randomUUID());
  const name = `Way back ${suffix}`;
  await signIn(page);
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${project},${name},${'/e2e/b' + suffix})`;
    await sql`INSERT INTO workflows(id,name,project_id,max_depth) VALUES(${workflow},${name},${project},8)`;
    await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES
      (${workflow},0,'Develop','role','Dev','Work',${sql.json({ on_complete: { step: 'QA' } })}),
      (${workflow},1,'QA','role','QA','Check',${sql.json({ on_complete: { step: 'Merge' } })}),
      (${workflow},2,'Merge','merge_gate','merge','',${sql.json({ on_complete: { end: true } })})`;

    await page.goto('/workflows');
    await page.getByRole('button', { name, exact: true }).click();
    const drawer = page.getByRole('dialog', { name });
    const merge = drawer.getByRole('group', { name: 'Step 3', exact: true });
    const back = merge.getByLabel('If the pull request needs work');
    await expect(back).toContainText('Stop and ask me');
    await choose(back, { label: 'Back to: Develop' });
    await expect(drawer.getByText('takes up to 11 hand-offs')).toBeVisible();
    await drawer.getByLabel('Hand-off limit').fill('11');
    await expect(drawer.getByText('takes up to 11 hand-offs')).toHaveCount(0);
    await drawer.getByLabel('Hand-off limit').fill('');
    await expect(drawer.getByText('Empty = automatic, now 11')).toBeVisible();
    if (process.env.SHOT_DIR) {
      await merge.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.SHOT_DIR}/way-back-editor.png` });
    }
    await drawer.getByRole('button', { name: 'Save' }).click();
    await expect(drawer).toHaveCount(0);
    const [step] = await sql`SELECT id, transition FROM workflow_steps
      WHERE workflow_id=${workflow} AND name='Merge'`;
    expect(step.transition.on_needs_work).toEqual({ back: 'Develop' });

    const [task] = await sql`INSERT INTO tasks(title) VALUES(${'Task ' + suffix}) RETURNING id`;
    const target = { host: 'github', owner: 'acme', repo: 'app', number: 12, method: 'squash' };
    const input = {
      merge: { ...target, connection: null, worktree: null, feedback: { bots: [], seen: [] } },
      workflowInstanceId: instance,
      stepId: step.id,
    };
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,reason,input)
      VALUES(${run},${project},${task.id},'claude','Merge pull request #12','queued','confirm',${sql.json(input)})`;
    await sql`INSERT INTO workflow_instances(id,workflow_id,task_id,current_step_id,status,current_run_id)
      VALUES(${instance},${workflow},${task.id},${step.id},'running',${run})`;
    const request = {
      kind: 'workflow',
      action: 'start_step',
      instanceId: instance,
      stepName: 'Merge',
      taskTitle: `Task ${suffix}`,
      reason: null,
      title: 'Merge PR #12?',
      sendBackTo: 'Develop',
    };
    await sql`INSERT INTO approvals(id,run_id,request) VALUES(${randomUUID()},${run},${sql.json(request)})`;

    await page.reload();
    await page.getByRole('button', { name: 'Open approvals' }).click();
    const card = page.locator('li[data-approval-card]', { hasText: `Task ${suffix}` });
    await expect(card).toContainText('Merge PR #12?');
    if (process.env.SHOT_DIR)
      await card.screenshot({ path: `${process.env.SHOT_DIR}/way-back-card.png` });
    await card.getByRole('button', { name: 'Send back to Develop' }).click();
    await expect(card).toHaveCount(0);
    const sent = await sql`SELECT type FROM commands WHERE run_id=${run}`;
    expect(sent.map((c: { type: string }) => c.type)).toEqual(['pr-feedback']);

    await page.goto('/settings/projects');
    await page.getByRole('button', { name: `Settings for ${name}` }).click({ timeout: 15000 });
    const bots = page.getByLabel(`Review bots for ${name}`);
    await bots.fill('@CodeRabbitAI[bot]');
    await bots.blur();
    await expect(bots).toHaveValue('coderabbitai');
  } finally {
    await sql`DELETE FROM workflow_instances WHERE id=${instance}`;
    await sql`DELETE FROM workflows WHERE id=${workflow}`;
    await sql`DELETE FROM approvals WHERE run_id=${run}`;
    await sql`DELETE FROM commands WHERE run_id=${run}`;
    await sql`UPDATE runs SET status='cancelled' WHERE id=${run}`;
    await sql`UPDATE projects SET archived_at=now() WHERE id=${project}`;
    await sql.end();
  }
});
