import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');

// #189: a quiet run says so where people look, names what it did last, and can be cancelled.
test('shows a quiet run and changes when it warns', async ({ page }) => {
  test.setTimeout(90000);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const suffix = Date.now().toString(36);
  const [project, run] = [randomUUID(), randomUUID()];
  const since = new Date(Date.now() - 125 * 60000);
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${project},${'Quiet ' + suffix},${'/e2e/q' + suffix})`;
    // The runner of the browser tests is away, so the worker keeps the mark.
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,created_at,updated_at,quiet_since,quiet_at)
      VALUES(${run},${project},'claude',${'Quiet work ' + suffix},'running','{}',${since},${since},${since},now())`;
    await sql`INSERT INTO events(id,run_id,source_id,sequence,type,data,at)
      VALUES(${randomUUID()},${run},${'q' + suffix},1,'tool',${sql.json({ phase: 'started', id: '1', name: 'Bash', input: { command: 'npm run build' } })},${since})`;
    await signIn(page);
    await page.goto('/runs');
    await expect(page.getByRole('link', { name: new RegExp(suffix) }).first()).toContainText(
      'No activity for 2 h 5 min',
    );
    await page.goto(`/runs/${run}`);
    const notice = page.getByRole('status').filter({ hasText: 'No activity for 2 h' });
    await expect(notice).toContainText('Last, it started Bash (npm run build) at');
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/quiet-run.png` });
    await page.getByRole('button', { name: 'Cancel run' }).click();
    await expect(page.getByText('Cancellation requested')).toBeVisible();

    await page.goto('/settings/policies');
    await page.getByLabel('Minutes before a quiet run is reported').fill('45');
    await page.getByRole('button', { name: 'Save minutes' }).click();
    await expect(page.getByText('45 minutes without activity')).toBeVisible();
    await page.getByRole('button', { name: 'Turn off' }).click();
    await expect(page.getByRole('button', { name: 'Turn on' })).toBeVisible();
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/quiet-setting.png` });
  } finally {
    await sql`DELETE FROM settings WHERE key='quietRuns'`;
    await sql`UPDATE runs SET status='cancelled' WHERE id=${run}`;
    await sql.end();
  }
});
