import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { choose } from './select';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');

/** Headless Chromium shows no system notifications; this keeps what the page asked for. */
const fakeNotifications = (permission: string) => {
  const shown: { title: string; body: string; onclick?: () => void }[] = [];
  class Fake {
    static permission = 'default';
    static requestPermission = async () => (Fake.permission = permission);
    onclick?: () => void;
    body: string;
    constructor(
      public title: string,
      options: { body: string },
    ) {
      this.body = options.body;
      shown.push(this);
    }
    close() {}
  }
  Object.assign(window, { Notification: Fake, shown });
};
const titles = () => (window as any).shown.map((x: any) => x.title);

// #179: an approval reaches this browser and a webhook, and opens the request.
test('tells about an approval in the browser and through a webhook', async ({ page }) => {
  // Five pages, each compiled on first use, plus two worker ticks.
  test.setTimeout(90000);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const got: any[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (x) => (body += x));
    req.on('end', () => {
      if (req.url === '/hook') got.push(JSON.parse(body));
      res.writeHead(req.url === '/hook' ? 200 : 404).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const suffix = Date.now().toString(36);
  const [project, run, approval] = Array.from({ length: 3 }, () => randomUUID());
  await page.addInitScript(fakeNotifications, 'granted');
  await signIn(page);
  try {
    await page.goto('/settings/notifications');
    await page.getByRole('switch', { name: 'Notifications in this browser' }).click();
    await expect.poll(() => page.evaluate(titles)).toEqual(['Notifications are on']);
    await expect(page.getByLabel('Needs you')).toBeChecked();

    await page.getByRole('button', { name: 'Add webhook' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add webhook' });
    await dialog.getByLabel('Name').fill(`Phone ${suffix}`);
    await choose(dialog.getByLabel('Format'), { label: 'JSON' });
    await dialog.getByLabel('Address').fill(`${address}/wrong`);
    await dialog.getByRole('button', { name: 'Add webhook' }).click();
    const row = page.getByTestId('notification-webhook').filter({ hasText: `Phone ${suffix}` });
    await row.getByRole('button', { name: 'Send test' }).click();
    await expect(row).toContainText('The address answered HTTP 404');
    await row.getByRole('button', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: `Edit Phone ${suffix}` });
    await edit.getByLabel('Address').fill(`${address}/hook`);
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit).toHaveCount(0);
    await row.getByRole('button', { name: 'Send test' }).click();
    await expect(page.getByText(`Test sent to Phone ${suffix}`)).toBeVisible();
    await expect(row).not.toContainText('HTTP 404');
    expect(got.map((x) => x.title)).toEqual(['Crewfloor can reach you here']);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/notifications.png` });

    await sql`INSERT INTO projects(id,name,path) VALUES(${project},${'Notify ' + suffix},${'/e2e/n' + suffix})`;
    const [task] =
      await sql`INSERT INTO tasks(title) VALUES(${'Fix login ' + suffix}) RETURNING id`;
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,input)
      VALUES(${run},${project},${task.id},'claude','x','waiting_approval','{}')`;
    const request = { toolName: 'Bash', input: { command: 'cat s3cret' }, title: 'cat s3cret' };
    await sql`INSERT INTO approvals(id,run_id,request) VALUES(${approval},${run},${sql.json(request)})`;

    const title = 'An agent asks for permission to run a command';
    await expect.poll(() => page.evaluate(titles), { timeout: 15000 }).toContain(title);
    await expect.poll(() => got.length, { timeout: 15000 }).toBe(2);
    expect(got[1]).toMatchObject({ title, text: `Fix login ${suffix}` });
    expect(got[1].url).toContain(`/runs/${run}?approvals=1`);
    expect(JSON.stringify(got)).not.toContain('s3cret');

    // Clicking the notification opens the run with its request next to it.
    await page.evaluate(() => (window as any).shown.at(-1).onclick());
    await expect(page).toHaveURL(new RegExp(`/runs/${run}`));
    const panel = page.getByRole('complementary', { name: 'Side panel' });
    await expect(panel.getByRole('tab', { name: /Approvals/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // So does the link from the webhook, in a fresh page.
    await page.goto(`/office`);
    await panel.getByRole('tab', { name: 'Activity' }).click();
    await page.goto(`/runs/${run}?approvals=1`);
    await expect(panel.getByRole('tab', { name: /Approvals/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page).toHaveURL(new RegExp(`/runs/${run}$`));

    page.on('dialog', (d) => void d.accept());
    await page.goto('/settings/notifications');
    await row.getByRole('button', { name: 'Delete' }).click();
    await expect(row).toHaveCount(0);
  } finally {
    await sql`DELETE FROM notification_channels WHERE name=${'Phone ' + suffix}`;
    await sql`UPDATE approvals SET decision='expired', resolved_at=now() WHERE id=${approval}`;
    await sql`UPDATE runs SET status='cancelled' WHERE id=${run}`;
    await sql.end();
    server.close();
  }
});

test('says how to allow notifications the browser blocks', async ({ page }) => {
  await page.addInitScript(fakeNotifications, 'denied');
  await signIn(page);
  await page.goto('/settings/notifications');
  const toggle = page.getByRole('switch', { name: 'Notifications in this browser' });
  await toggle.click();
  await expect(page.getByText('This browser blocks notifications')).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
});
