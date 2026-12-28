import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');

// #224: a message written while the agent works waits for the run's end.
test('keeps a message while the agent works and sends it when the run completes', async ({
  page,
}) => {
  test.setTimeout(90000);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const suffix = Date.now().toString(36);
  const [project, done, stopped] = Array.from({ length: 3 }, () => randomUUID());
  const add = (id: string) =>
    sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,session_id,worktree)
      VALUES(${id},${project},'claude',${'Queue ' + suffix},'running',
        ${sql.json({ projectId: project, provider: 'claude', prompt: 'Queue' })},${'s-' + id},'/e2e/wt')`;
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${project},${'Queue ' + suffix},${'/e2e/q' + suffix})`;
    await add(done);
    await add(stopped);
    await signIn(page);

    await page.goto(`/runs/${done}`);
    const box = page.getByLabel('Message the agent');
    const send = page.getByRole('button', { name: 'Send when this run ends' });
    const waiting = page.getByRole('group', { name: 'Waiting message' });
    await box.fill('Also add a test');
    await send.click();
    await expect(waiting).toContainText('Sent when this run ends');
    await expect(box).toHaveValue('');
    // Kept on the server: a reload does not lose it.
    await page.reload();
    await expect(waiting).toContainText('Also add a test');
    await waiting.getByRole('button', { name: 'Edit' }).click();
    await expect(waiting).toHaveCount(0);
    await expect(box).toHaveValue('Also add a test');
    await send.click();
    await expect(waiting).toBeVisible();
    await box.fill('And the docs');
    await send.click();
    await expect(waiting).toContainText('And the docs');
    await expect(waiting).toContainText('Also add a test');

    await sql`UPDATE runs SET status='completed', updated_at=now() WHERE id=${done}`;
    await expect(page).not.toHaveURL(new RegExp(done), { timeout: 40000 });
    await expect(page.getByRole('region', { name: 'Conversation' })).toContainText('And the docs');
    const next = await sql`SELECT prompt FROM runs WHERE input->>'sessionId'=${'s-' + done}`;
    expect(next).toHaveLength(1);
    expect(next[0].prompt).toBe('Also add a test\n\nAnd the docs');

    await page.goto(`/runs/${stopped}`);
    await box.fill('Not after a stop');
    await send.click();
    await expect(waiting).toBeVisible();
    await sql`UPDATE runs SET status='cancelled', updated_at=now() - interval '1 minute' WHERE id=${stopped}`;
    await expect(waiting).toContainText('Not sent, because the run was stopped');
    await waiting.getByRole('button', { name: 'Remove' }).click();
    await expect(waiting).toHaveCount(0);
    await expect(page.getByLabel('Continue this session')).toBeVisible();
  } finally {
    await sql`DELETE FROM runs WHERE project_id=${project}`;
    await sql`DELETE FROM projects WHERE id=${project}`;
    await sql.end();
  }
});
