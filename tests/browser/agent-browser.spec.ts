import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

const env = fs.readFileSync('.env', 'utf8');
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';
const headers = { Authorization: `Bearer ${runnerToken}` };
const install = 'npx playwright install chrome';

test('give an agent its own browser, and see what it still needs (#285)', async ({ page }) => {
  test.setTimeout(90_000);
  const shot = async (name: string) => {
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png` });
  };
  const beat = (ready: boolean) =>
    page.request.post('/api/v1/runner/heartbeat', {
      headers,
      data: {
        protocolVersion: 1,
        providers: { browser: { ready, install } },
        activeRunIds: [],
        connections: {},
      },
    });
  await page.goto('/agents');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
  const name = `Bw${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post('/api/v1/agents', { data: { name, runtime: 'claude' } });
  expect(created.status(), await created.text()).toBe(201);
  const agent = await created.json();
  try {
    await beat(false);
    await page.goto('/agents');
    await page.getByRole('button', { name: 'Departments', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await page
      .getByRole('region', { name: `Agent ${name}` })
      .getByRole('button', { name: 'Edit' })
      .click();
    const drawer = page.getByRole('dialog', { name });
    const section = drawer.locator('#agent-browser');
    await expect(section.getByRole('radio', { name: 'Off' })).toBeChecked();
    await section.getByRole('radio', { name: 'Its own browser' }).check();
    await expect(section).toContainText('Chrome was not found on');
    await expect(section).toContainText(install);
    await expect(section).toContainText('Playwright plugin is not installed yet');
    const asking = section.getByRole('switch', { name: 'Use the browser without asking' });
    await expect(asking).toBeChecked();
    await asking.click();
    await expect(section).toContainText("follows the agent's permission for outside tools");
    await section.getByRole('switch', { name: 'Add proof to the task' }).click();
    await section.scrollIntoViewIfNeeded();
    await shot('agent-browser');

    // The install dialog opens over the editor, whose form stays open and unsaved.
    await section.getByRole('button', { name: 'Install plugin' }).click();
    // Not with Escape: within a few milliseconds of opening, that key still goes to the editor.
    const installing = page.getByRole('dialog', { name: 'Install playwright' });
    await installing.getByRole('button', { name: 'Close dialog' }).click();
    await expect(installing).toBeHidden();
    await expect(section).toBeVisible();

    await drawer.getByRole('button', { name: 'Save' }).click();
    await expect(drawer).toBeHidden();
    const saved = await (await page.request.get(`/api/v1/agents/${agent.id}`)).json();
    expect(saved.browser).toEqual({ mode: 'own', withoutAsking: false, proof: true });

    // The same is said before a run starts.
    await page.goto(`/runs`);
    await page
      .getByRole('button', { name: /launch/i })
      .first()
      .click();
    const launch = page.getByRole('dialog', { name: 'Launch an agent' });
    await choose(launch.getByRole('combobox', { name: 'Agent', exact: true }), agent.id);
    await expect(launch.getByRole('note')).toContainText('Chrome was not found on');
    await expect(launch.getByRole('note')).toContainText('The Playwright plugin is not installed');
    await shot('launch-browser');
  } finally {
    await beat(true);
    await page.request.delete(`/api/v1/agents/${agent.id}`);
  }
});
