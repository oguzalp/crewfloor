import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { signIn } from './sign-in';

const suffix = Date.now().toString(36);
const linus = `Linus${suffix}`;
const quinn = `Quinn${suffix}`;

async function create(page: Page, path: string, data: object) {
  const response = await page.request.post(`/api/v1/${path}`, {
    data,
    headers: { 'Idempotency-Key': randomUUID() },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

test('typing @ suggests agents in the command bar and in Chat', async ({ page }) => {
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
  const project = await create(page, 'projects', {
    name: `Mentions ${suffix}`,
    path: `${process.cwd()}/test-results/mentions-${suffix}`,
  });
  const linusAgent = await create(page, 'agents', { name: linus, runtime: 'codex' });
  const quinnAgent = await create(page, 'agents', { name: quinn, runtime: 'codex' });
  await page.reload();

  const list = page.getByRole('listbox', { name: 'Agents' });
  const bar = page.getByLabel('Task for the agent');
  await bar.pressSequentially('@Li');
  await expect(list.getByRole('option', { name: linus })).toBeVisible();
  await expect(list.getByRole('option', { name: quinn })).toHaveCount(0);
  await bar.press('Escape');
  await expect(list).toHaveCount(0);
  await bar.pressSequentially(`nus${suffix.slice(0, -1)}`);
  await bar.press('Enter');
  await expect(bar).toHaveValue(`@${linus} `);
  await expect(list).toHaveCount(0);

  // A new chat: the pick selects the agent and leaves the box empty.
  await page.goto(`/chat?agent=${quinnAgent.id}`);
  const composer = page.getByRole('form', { name: 'Composer' });
  const message = composer.getByLabel('Message');
  await expect(composer.getByLabel('Agent', { exact: true })).toContainText(quinn);
  await message.pressSequentially(`@${linus.slice(0, -1)}`);
  await list.getByRole('option', { name: linus }).click();
  await expect(composer.getByLabel('Agent', { exact: true })).toContainText(linus);
  await expect(message).toHaveValue('');

  // A typed name wins over the picked agent.
  const sent: unknown[] = [];
  await page.route('**/api/v1/conversations', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 500, json: { error: 'Stopped by the test' } });
  });
  await message.fill(`@${quinn} hello`);
  await composer.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => sent[0]).toMatchObject({ agentId: quinnAgent.id, prompt: 'hello' });
  await page.unroute('**/api/v1/conversations');

  // A started chat stays with its agent, so another one opens a new chat.
  const { conversation } = await create(page, 'conversations', {
    agentId: linusAgent.id,
    projectId: project.id,
    prompt: 'Mention fixture; do not execute',
  });
  await page.goto(`/chat/${conversation.id}`);
  await message.pressSequentially(`@${quinn.slice(0, -1)}`);
  await expect(list.getByRole('option', { name: quinn })).toContainText('New chat');
  await message.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/chat\\?agent=${quinnAgent.id}$`));
  await expect(composer.getByLabel('Agent', { exact: true })).toContainText(quinn);
});
