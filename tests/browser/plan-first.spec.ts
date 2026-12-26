import { test, expect } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { choose } from './select';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

// #188: a plan is asked for in the launch dialog, read on its run and started from its card.
test('launches with a plan first, asks for changes and approves', async ({ page }) => {
  test.setTimeout(90000);
  const suffix = Date.now().toString(36);
  const title = `Plan task ${suffix}`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const projectId = randomUUID();
  const session = randomUUID();
  let taskId = '';
  /** What the agent does in a round: hands over a plan and ends. */
  const plans = async (runId: string, text: string, version: number) => {
    await sql`UPDATE runs SET status='completed', session_id=${session}, worktree='/wt/plan',
      updated_at=now() WHERE id=${runId}`;
    const [file] =
      await sql`INSERT INTO deliverables(task_id,run_id,name,version,mime,size,sha256,content)
      VALUES(${taskId},${runId},'plan.md',${version},'text/markdown',${text.length},${sha(text)},${Buffer.from(text)}) RETURNING id`;
    const request = {
      kind: 'plan',
      title: 'Pia has a plan ready',
      deliverableId: file.id,
      name: 'plan.md',
      version,
    };
    await sql`INSERT INTO approvals(id,run_id,request) VALUES(${randomUUID()},${runId},${sql.json(request)})`;
  };
  const newest = async (n: number) => {
    const all = () => sql`SELECT * FROM runs WHERE task_id=${taskId} ORDER BY created_at DESC`;
    await expect.poll(async () => (await all()).length, { timeout: 15000 }).toBe(n);
    return (await all())[0];
  };
  await signIn(page);
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},${'Plan ' + suffix},${'/e2e/p' + suffix})`;
    [{ id: taskId }] = await sql`INSERT INTO tasks(title) VALUES(${title}) RETURNING id`;
    const agent = await page.request.post('/api/v1/agents', {
      data: { name: `Pia ${suffix}`, runtime: 'claude' },
    });
    expect(agent.ok()).toBe(true);

    await page.goto('/tasks');
    await page.getByRole('button', { name: `Open task ${title}` }).click();
    await page.getByRole('button', { name: 'Start linked run' }).click();
    const dialog = page.getByRole('dialog');
    await choose(dialog.getByRole('combobox', { name: 'Agent' }), { label: `Pia ${suffix}` });
    await choose(dialog.getByRole('combobox', { name: 'Project' }), { label: `Plan ${suffix}` });
    await dialog.getByLabel(/Plan first/).check();
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/plan-launch.png` });
    await dialog.getByRole('button', { name: 'Launch agent' }).click();
    const first = await newest(1);
    expect(first.input.planFirst).toBe(true);
    await page.goto(`/runs/${first.id}`);
    await expect(page.getByText('Plan first: the agent writes a plan')).toBeVisible();

    await plans(first.id, '# Fix the login\n\n1. Add a test', 1);
    await page.goto(`/runs/${first.id}?approvals=1`);
    const card = page.locator('[data-approval-card]').filter({ hasText: title });
    await expect(card).toContainText('Pia has a plan ready');
    await page.getByRole('button', { name: 'Open plan.md version 1' }).click();
    const file = page.getByRole('dialog', { name: 'plan.md' });
    await expect(file.getByRole('heading', { name: 'Fix the login' })).toBeVisible();
    await expect(file.getByRole('button', { name: 'Approve and start' })).toBeVisible();
    await page.keyboard.press('Escape');
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/plan-card.png` });

    await card.getByRole('button', { name: 'Request changes' }).click();
    await card.getByLabel('What should change?').fill('Say how to undo it');
    await card.getByRole('button', { name: 'Send changes' }).click();
    const second = await newest(2);
    expect(second.input.planFirst).toBe(true);
    expect(second.prompt).toContain('Say how to undo it');
    await expect(card).toHaveCount(0);

    await plans(second.id, '# Fix the login, with a way back', 2);
    await expect(card).toContainText('Read plan.md · v2', { timeout: 15000 });
    await card.getByRole('button', { name: 'Approve and start' }).click();
    const third = await newest(3);
    expect(third.input).not.toHaveProperty('planFirst');
    expect(third.input.sessionId).toBe(session);
    await expect(card).toHaveCount(0);
  } finally {
    await sql`UPDATE approvals SET decision='expired', resolved_at=now() WHERE decision IS NULL
      AND run_id IN (SELECT id FROM runs WHERE project_id=${projectId})`;
    await sql`UPDATE runs SET status='cancelled' WHERE project_id=${projectId}`;
    await sql.end();
  }
});
