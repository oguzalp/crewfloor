import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const env = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';

// #220: a thread posted the way the runner posts it shows in the task drawer, with a comment box.
test('the task drawer shows the tracker thread', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const title = `Tracker task ${suffix}`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  let sourceId = '';
  try {
    // A source that never syncs: the thread below is the only tracker data.
    [{ id: sourceId }] =
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Comments ' + suffix},'github','infinity') RETURNING id`;
    await sql`INSERT INTO tasks(title,source_id,external_id,external_url) VALUES(${title},${sourceId},'1','https://github.com/o/r/issues/1')`;
    const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 10, m)).toISOString();
    const posted = await page.request.post(`/api/v1/runner/task-sources/${sourceId}/comments`, {
      headers: { Authorization: `Bearer ${runnerToken}` },
      data: {
        externalId: '1',
        truncated: false,
        comments: [
          {
            id: '11',
            author: 'ada',
            body: 'Please also cover **the edge case**.\n\n<img src=x onerror=alert(1)>',
            createdAt: at(0),
            updatedAt: at(5),
            origin: 'tracker',
          },
          {
            id: '12',
            author: 'crewfloor-bot',
            body: 'Run completed',
            createdAt: at(10),
            updatedAt: at(10),
            origin: 'crewfloor',
          },
        ],
      },
    });
    expect(posted.status()).toBe(200);

    await page.goto('/tasks');
    await signIn(page);
    await page.getByRole('button', { name: `Open task ${title}` }).click();
    const thread = page.getByRole('region', { name: 'Comments' });
    await expect(thread.getByText('the edge case')).toBeVisible();
    await expect(thread.locator('strong', { hasText: 'the edge case' })).toBeVisible();
    // Raw HTML in a comment is shown as text, never rendered.
    await expect(thread.locator('img')).toHaveCount(0);
    await expect(thread.getByText(/ada .*edited/)).toBeVisible();
    await expect(thread.getByText(/crewfloor-bot · Crewfloor/)).toBeVisible();
    await expect(thread.getByText('Run completed')).toBeVisible();

    await thread.getByRole('textbox', { name: 'Add a comment' }).fill('On it.');
    await thread.getByRole('button', { name: 'Comment' }).click();
    await expect(thread.getByText(/You · Crewfloor .*waiting for the next sync/)).toBeVisible();
    await expect(thread.getByText('On it.')).toBeVisible();
    await expect(thread.getByRole('textbox')).toHaveValue('');
  } finally {
    if (sourceId) {
      await sql`DELETE FROM tasks WHERE source_id=${sourceId}`;
      await sql`DELETE FROM task_sources WHERE id=${sourceId}`;
    }
    await sql.end();
  }
});

// #223: a push given up after five attempts shows on the tracker row and the task, with Retry.
test('a failed push is visible and retryable', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const title = `Failed push ${suffix}`;
  const name = `Pushes ${suffix}`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  let sourceId = '';
  try {
    [{ id: sourceId }] =
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${name},'github','infinity') RETURNING id`;
    const [task] =
      await sql`INSERT INTO tasks(title,source_id,external_id,external_url) VALUES(${title},${sourceId},'1','https://github.com/o/r/issues/1') RETURNING id`;
    const fail = () =>
      sql`INSERT INTO task_outbox(task_id,op,payload,attempts,last_error) VALUES(${task.id},'status','{"status":"review"}',5,'tracker said no')`;

    await fail();
    await page.goto('/settings/trackers');
    await signIn(page);
    const row = page.getByTestId('tracker-row').filter({ hasText: name });
    await expect(row.getByText('1 not sent: tracker said no')).toBeVisible();
    await row.getByRole('button', { name: 'Retry' }).click();
    await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);

    await sql`DELETE FROM task_outbox WHERE task_id=${task.id}`;
    await fail();
    await page.goto('/tasks');
    await page.getByRole('button', { name: `Open task ${title}` }).click();
    const unsent = page.getByRole('region', { name: 'Not sent' });
    await expect(unsent.getByText('Status change to review: tracker said no')).toBeVisible();
    await unsent.getByRole('button', { name: 'Retry' }).click();
    await expect(unsent).toHaveCount(0);
  } finally {
    if (sourceId) {
      await sql`DELETE FROM tasks WHERE source_id=${sourceId}`;
      await sql`DELETE FROM task_sources WHERE id=${sourceId}`;
    }
    await sql.end();
  }
});

// #94: a local task has its own thread in the drawer.
test('a local task keeps its own comments', async ({ page }) => {
  const title = `Local thread ${Date.now().toString(36)}`;
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  const created = await page.request.post('/api/v1/tasks', { data: { title } });
  expect(created.ok()).toBeTruthy();
  await page.reload();
  await page.getByRole('button', { name: `Open task ${title}` }).click();
  const thread = page.getByRole('region', { name: 'Comments' });
  await expect(thread.getByText('No comments yet.')).toBeVisible();
  await thread.getByRole('textbox', { name: 'Add a comment' }).fill('Note to self');
  await thread.getByRole('button', { name: 'Comment' }).click();
  await expect(thread.getByText('Note to self')).toBeVisible();
  await expect(thread.getByText(/waiting for the next sync/)).toHaveCount(0);
});
