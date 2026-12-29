import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');
const diff = [
  'diff --git a/src/price.ts b/src/price.ts',
  '--- a/src/price.ts',
  '+++ b/src/price.ts',
  '@@ -10,4 +10,5 @@ export function price() {',
  '   const net = amount * count;',
  '-  return net;',
  '+  const tax = net * 0.2;',
  '+  return net + tax;',
  ' }',
  ' // end',
  'diff --git a/docs/price.md b/docs/price.md',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/docs/price.md',
  '@@ -0,0 +1,2 @@',
  '+# Price',
  '+<img src=x onerror="document.title=1">',
  '',
].join('\n');

// #177: notes on a run's diff survive a reload and reach the agent as one continuation.
test('leaves notes on lines of a diff and sends them to the agent', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const projectId = randomUUID();
  const runId = randomUUID();
  const session = randomUUID();
  await signIn(page);
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},${'Review ' + suffix},${'/e2e/r' + suffix})`;
    const [task] =
      await sql`INSERT INTO tasks(title) VALUES(${'Review task ' + suffix}) RETURNING id`;
    const input = { projectId, taskId: task.id, provider: 'claude', prompt: 'Add tax' };
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,input,session_id,worktree)
      VALUES(${runId},${projectId},${task.id},'claude','Add tax','completed',${sql.json(input)},${session},'/wt/e2e')`;
    await sql`INSERT INTO events(id,run_id,source_id,sequence,type,data,at)
      VALUES(${randomUUID()},${runId},${'e2e-' + runId},1,'artifact',${sql.json({ kind: 'diff', text: diff })},now())`;

    await page.goto(`/runs/${runId}`);
    const changes = page.getByRole('region', { name: 'Changes', exact: true });
    const price = changes.getByRole('region', { name: 'src/price.ts' });
    const doc = changes.getByRole('region', { name: 'docs/price.md' });
    // Files start closed; an open one is coloured by its language.
    await expect(price).not.toContainText('const tax');
    await price.getByRole('button', { name: 'src/price.ts', exact: true }).click();
    await expect(price).toContainText('const tax = net * 0.2;');
    const colour = (text: string) =>
      price
        .locator('code span')
        .filter({ hasText: new RegExp(`^${text}$`) })
        .first()
        .evaluate((el) => getComputedStyle(el).color);
    expect(await colour('const')).not.toBe(await colour('tax'));
    await doc.getByRole('button', { name: 'docs/price.md', exact: true }).click();
    await expect(doc).toContainText('<img src=x');
    await expect(changes.locator('img')).toHaveCount(0);

    await price.getByRole('button', { name: 'Add a note on line 11' }).click();
    await price
      .getByRole('button', { name: 'Add a note on line 12' })
      .click({ modifiers: ['Shift'] });
    await price.getByLabel('Note on lines 11–12').fill('Read the rate from settings');
    await price.getByRole('button', { name: 'Save note' }).click();
    await doc.getByRole('button', { name: 'Add a note on docs/price.md' }).click();
    await doc.getByLabel('Note on the whole file').fill('Not needed');
    await doc.getByRole('button', { name: 'Save note' }).click();

    await page.reload();
    // A closed file says that it holds notes.
    await expect(price).toContainText('1 note');
    await price.getByRole('button', { name: 'src/price.ts', exact: true }).click();
    await doc.getByRole('button', { name: 'docs/price.md', exact: true }).click();
    await expect(price.getByRole('group', { name: 'Note on lines 11–12' })).toContainText(
      'Read the rate from settings',
    );
    await doc.getByRole('button', { name: 'Edit' }).click();
    await doc.getByLabel('Note on the whole file').fill('Remove this file');
    await doc.getByRole('button', { name: 'Save note' }).click();
    await changes.getByLabel('Message for the agent').fill('Nearly there');
    if (process.env.SHOT_DIR)
      await changes.screenshot({ path: `${process.env.SHOT_DIR}/diff-notes.png` });
    await changes.getByRole('button', { name: 'Send to agent (2)' }).click();

    await expect(page).not.toHaveURL(new RegExp(runId));
    await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/);
    const [next] = await sql`SELECT id, prompt FROM runs WHERE task_id=${task.id} AND id<>${runId}`;
    expect(page.url()).toContain(next.id);
    expect(next.prompt).toContain('1. `src/price.ts`, lines 11–12');
    expect(next.prompt).toContain('+  const tax = net * 0.2;\n+  return net + tax;');
    expect(next.prompt).toContain('Remove this file');

    // The first run's diff is older than the files now: readable, without notes.
    await page.goto(`/runs/${runId}`);
    await expect(page.getByRole('link', { name: 'Review its newest run' })).toBeVisible();
    await expect(changes.getByRole('button', { name: /Add a note/ })).toHaveCount(0);
    expect(await page.evaluate((id) => localStorage.getItem(`crewfloor-review-${id}`), runId)).toBe(
      null,
    );
  } finally {
    await sql`UPDATE runs SET status='completed' WHERE project_id=${projectId}`;
    await sql.end();
  }
});
