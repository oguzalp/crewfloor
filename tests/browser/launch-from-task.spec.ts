import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');

// #22: Launch from a task starts from the task's brief and an agent, never an empty custom run.
test('Start linked run prefills the brief and picks an agent', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const title = `Launch task ${suffix}`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await signIn(page);
  try {
    const [{ id: sourceId }] =
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Launch ' + suffix},'github','infinity') RETURNING id`;
    await sql`INSERT INTO tasks(title,description,source_id,external_id,external_url) VALUES(${title},${'Fix the **retry** button.'},${sourceId},'1','https://github.com/o/r/issues/1')`;
    const agent = await page.request.post('/api/v1/agents', {
      data: { name: `Launch ${suffix.slice(-6)}`, runtime: 'codex' },
    });
    expect(agent.ok()).toBe(true);

    await page.goto('/tasks');
    await page.getByRole('button', { name: `Open task ${title}` }).click();
    await page.getByRole('button', { name: 'Start linked run' }).click();
    const dialog = page.getByRole('dialog');
    const prompt = dialog.getByLabel('What should the agent do?');
    await expect(prompt).toHaveValue(
      `Work on this task: ${title}\n\nhttps://github.com/o/r/issues/1\n\nFix the **retry** button.`,
    );
    await expect(dialog.getByRole('combobox', { name: 'Agent' })).not.toContainText('No agent');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    await sql.end();
  }
});
