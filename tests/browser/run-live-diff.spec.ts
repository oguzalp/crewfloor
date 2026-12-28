import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');
const added = (file: string, line: string) =>
  `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,1 @@\n+${line}\n`;

// #225: the changes of a working run, before it ends.
test('shows the changes while the agent works and keeps what was folded', async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const suffix = Date.now().toString(36);
  const [project, run] = [randomUUID(), randomUUID()];
  const diff = (sequence: number, text: string) =>
    sql`INSERT INTO events(id,run_id,source_id,sequence,type,data) VALUES(${randomUUID()},${run},
      ${'live' + run},${sequence},'artifact',${sql.json({ kind: 'diff', live: true, text })})`;
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${project},${'Live ' + suffix},${'/e2e/l' + suffix})`;
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,session_id)
      VALUES(${run},${project},'claude',${'Live ' + suffix},'running','{}',${'live-' + suffix})`;
    await signIn(page);
    await page.goto(`/runs/${run}`);
    const side = page.getByRole('complementary', { name: 'Side panel' });
    await expect(side).toContainText('No changed files yet.');

    await diff(1, added('src/middle.ts', 'const middle = 1;'));
    await expect(side.getByRole('tab', { name: 'Changes (1)' })).toBeVisible();
    await expect(side).toContainText('The agent is still working. Updated just now.');
    await expect(side).toContainText('const middle = 1;');
    await side.locator('summary, [aria-expanded]').filter({ hasText: 'src/middle.ts' }).click();
    await expect(side).not.toContainText('const middle = 1;');

    // A file that sorts before it joins: the folded one stays folded, the new one is open.
    await diff(2, added('src/a.ts', 'const a = 1;') + added('src/middle.ts', 'const middle = 1;'));
    await expect(side.getByRole('tab', { name: 'Changes (2)' })).toBeVisible();
    await expect(side).toContainText('const a = 1;');
    await expect(side).not.toContainText('const middle = 1;');
    // Notes wait for the end of the run.
    await expect(side.getByRole('button', { name: /Add a note/ })).toHaveCount(0);
  } finally {
    await sql`DELETE FROM events WHERE run_id=${run}`;
    await sql`DELETE FROM runs WHERE id=${run}`;
    await sql`DELETE FROM projects WHERE id=${project}`;
    await sql.end();
  }
});
