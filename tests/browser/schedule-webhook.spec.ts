import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

test('create a schedule that a message starts, send one and see its run', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/calendar');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();
  const suffix = Date.now().toString(36);
  const project = await (
    await page.request.post('/api/v1/projects', {
      data: { name: `Hook ${suffix}`, path: `${process.cwd()}/test-results/hook-${suffix}` },
    })
  ).json();
  const agent = await (
    await page.request.post('/api/v1/agents', {
      data: { name: `Hook ${suffix}`, runtime: 'codex' },
    })
  ).json();
  await page.reload();

  await page.getByRole('button', { name: 'New schedule' }).click();
  const create = page.getByRole('dialog', { name: 'Create a schedule' });
  const name = `On error ${suffix}`;
  await create.getByLabel('Schedule name').fill(name);
  await choose(create.getByLabel('Type'), 'webhook');
  await expect(create.getByLabel('Cron expression')).toBeHidden();
  await create.getByText('Pick from an example message').click();
  await create
    .getByLabel('Example message (JSON)')
    .fill('{"action":"opened","issue":{"title":"Boom"}}');
  await create.getByRole('button', { name: 'issue.title' }).click();
  await expect(create.getByLabel('Name of field 1')).toHaveValue('title');
  await create.getByRole('button', { name: 'Add condition' }).click();
  await create.getByLabel('Field of condition 1').fill('action');
  await create.getByLabel('Values of condition 1').fill('opened, reopened');
  // The run waits for an answer, so no provider is started.
  await create.getByLabel('Ask me before each run').check();
  await choose(create.getByRole('combobox', { name: 'Agent' }), agent.id);
  // The model comes from the list of the agent's runtime.
  const model = create.getByRole('combobox', { name: 'Model', exact: true });
  await expect(model).toHaveText("Agent's model (default)");
  await model.click();
  await create.getByPlaceholder('Search all models…').fill('sol');
  await create.getByRole('option', { name: /gpt-6\.2-sol/ }).click();
  await expect(create.getByRole('listbox')).toHaveCount(0);
  await choose(create.getByRole('combobox', { name: 'Project', exact: true }), project.id);
  await create.getByLabel('What should the agent do?').fill('Webhook fixture; do not execute');
  // Filled in by script, as a password manager does, so the browser's own length check stays out.
  const ownSecret = create.getByLabel('Secret from the other service (optional)');
  await expect(ownSecret).toHaveAttribute('autocomplete', 'new-password');
  await ownSecret.evaluate((el: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'short');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await create.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(create.getByRole('alert')).toContainText(
    'Secret from the other service: 16 to 500 characters',
  );
  await ownSecret.fill('');
  await create.getByRole('button', { name: 'Save', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: `Webhook of ${name}` });
  await expect(dialog).toBeVisible();
  const state = await (await page.request.get('/api/v1/state')).json();
  const saved = state.schedules.find((x: { name: string }) => x.name === name);
  expect(saved.data.launch.model).toBe('gpt-6.2-sol');
  const address = await dialog.getByLabel('Address', { exact: true }).inputValue();
  const secret = await dialog.getByLabel('Secret', { exact: true }).inputValue();
  expect(address).toMatch(/\/api\/v1\/hooks\/schedules\/[0-9a-f-]{36}$/);
  expect(secret).toMatch(/^whsec_/);
  await expect(dialog.getByText('No message yet.')).toBeVisible();

  const send = (data: object, key = secret) =>
    page.request.post(address, { data, headers: { authorization: `Bearer ${key}` } });
  expect((await send({ zen: 'ping' })).status()).toBe(200);
  expect((await send({ action: 'opened', issue: { title: 'Boom' } })).status()).toBe(200);
  expect((await send({ action: 'opened' }, 'wrong')).status()).toBe(401);
  const messages = dialog.getByRole('region', { name: 'Last messages' });
  await expect(messages.getByText('Did not match the conditions')).toBeVisible();
  await expect(messages.getByRole('link', { name: 'Started' })).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByText(/Refused a message .*secret or signature was wrong/)).toBeVisible();
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/webhook-dialog.png` });

  // The secret is gone after the dialog closes.
  await page.keyboard.press('Escape');
  const row = page.locator('.schedule-row', { hasText: name });
  await expect(row).toContainText('When a message arrives');
  await row.getByRole('button', { name: `Webhook of ${name}` }).click();
  await expect(dialog.getByLabel('Address', { exact: true })).toHaveValue(address);
  await expect(dialog.getByLabel('Secret', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Most runs in 24 hours').fill('5');
  await dialog.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Webhook saved')).toBeVisible();

  await messages.getByRole('link', { name: 'Started' }).click();
  await expect(page).toHaveURL(/\/runs\//);
  await expect(page.getByText('webhook-message').first()).toBeVisible();

  await page.goto('/calendar');
  await row.getByRole('button', { name: `Delete ${name}` }).click();
  await expect(row).toBeHidden();
});
