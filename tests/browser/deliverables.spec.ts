import { test, expect } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

// #159: a file an agent handed over opens on its task, takes changes and an approval.
test('opens, sends back and approves a deliverable on its task', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const title = `Report task ${suffix}`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const projectId = randomUUID();
  const runId = randomUUID();
  const token = `e2e-${randomUUID()}`;
  await signIn(page);
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},${'Files ' + suffix},${'/e2e/' + suffix})`;
    const [task] = await sql`INSERT INTO tasks(title) VALUES(${title}) RETURNING id`;
    const input = { projectId, platformTokenHash: sha(token) };
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,input)
      VALUES(${runId},${projectId},${task.id},'openrouter','Write it','running',${sql.json(input)})`;
    const add = async (name: string, text: string) => {
      const res = await page.request.post(`/api/v1/runner/runs/${runId}/platform/add_deliverable`, {
        headers: {
          'content-type': 'application/octet-stream',
          'x-crewfloor-run-token': token,
          'x-crewfloor-deliverable': encodeURIComponent(
            JSON.stringify({
              name,
              title: name === 'report.md' ? 'Market report' : undefined,
              sha256: sha(text),
            }),
          ),
        },
        data: Buffer.from(text),
      });
      expect(res.ok(), await res.text()).toBeTruthy();
    };
    await add(
      'report.md',
      '# Findings\n\n| Market | Size |\n| --- | --- |\n| TR | 12 |\n\n<img src=x onerror="document.title=1">',
    );
    await add('page.html', '<script>document.title="ran"</script>');
    await sql`UPDATE runs SET status='completed' WHERE id=${runId}`;

    await page.goto('/tasks');
    await page.getByRole('link', { name: `Open task ${title}` }).click();
    const files = page.getByRole('region', { name: 'Deliverables' });
    await expect(files).toContainText('Market report');
    await expect(files.getByText('Waiting')).toHaveCount(2);

    await files.getByRole('button', { name: 'Open page.html version 1' }).click();
    const page1 = page.getByRole('dialog', { name: 'page.html' });
    await expect(page1).toContainText('does not open here');
    await page1.getByRole('button', { name: 'Approve' }).click();
    await expect(page1).toBeHidden();
    await expect(files.getByText('Approved')).toHaveCount(1);
    await expect(files.getByRole('button', { name: 'Mark as done' })).toHaveCount(0);

    await files.getByRole('button', { name: 'Open report.md version 1' }).click();
    const report = page.getByRole('dialog', { name: 'Market report' });
    await expect(report.getByRole('heading', { name: 'Findings' })).toBeVisible();
    await expect(report.getByRole('cell', { name: 'TR' })).toBeVisible();
    await expect(report.locator('img')).toHaveCount(0);
    await report.getByRole('button', { name: 'Request changes' }).click();
    await report.getByLabel('What should change?').fill('Add Germany');
    await report.getByRole('button', { name: 'Send changes' }).click();
    // An OpenRouter run has no session, so the note goes on the task and the dialog says so.
    await expect(report.getByRole('status')).toContainText('now a comment on the task');
    await report.getByRole('button', { name: 'Close dialog' }).click();
    await expect(files.getByText('Changes requested')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Comments' })).toContainText('Add Germany');

    await files.getByRole('button', { name: 'Open report.md version 1' }).click();
    await report.getByRole('button', { name: 'Approve' }).click();
    await files.getByRole('button', { name: 'Mark as done' }).click();
    await expect(page.getByLabel(`Status of ${title}`)).toContainText(/done/i);
  } finally {
    await sql`UPDATE runs SET status='completed' WHERE id=${runId}`;
    await sql.end();
  }
});
