import { test, expect, type Page } from '@playwright/test';
import { signIn } from './sign-in';

const open = async (page: Page, path: string, heading: string) => {
  await page.goto(path);
  await signIn(page);
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
};
const row = (page: Page, id: string) => page.getByTestId('my-model').filter({ hasText: id });

test('search and pick a model in the agent editor adds it to My models (#204)', async ({
  page,
}) => {
  await open(page, '/agents', 'Agents');
  await page.getByRole('button', { name: 'New agent' }).click();
  const drawer = page.getByRole('dialog');
  const picker = drawer.getByRole('combobox', { name: 'Model', exact: true });
  await picker.click();
  const search = drawer.getByPlaceholder('Search all models…');
  await search.fill('haik');
  await drawer.getByRole('option', { name: /claude-haiku-5-5/ }).click();
  await expect(picker).toContainText(/haiku/i);
  // The pick is in the list before the agent is saved, and shows without a search.
  await picker.click();
  await expect(
    drawer.getByRole('group', { name: 'My models' }).getByRole('option', { name: /haiku-5-5/ }),
  ).toBeVisible();
  await expect(drawer.getByText('All models')).toBeHidden();
  await search.fill('sonn');
  await expect(drawer.getByRole('option').first()).toContainText(/sonnet/i);
  await page.goto('/settings/models');
  await expect(row(page, 'claude-haiku-5-5')).toBeVisible();
});

test('add a model, set and hold prices, remove it (#204)', async ({ page }) => {
  await open(page, '/settings/models', 'My models');
  const id = `e2e-model-${Date.now().toString(36)}`;
  const view = {
    models: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        provider: 'anthropic',
        modelId: id,
        name: null,
        addedBy: 'run',
        alias: false,
        price: {
          inputUsdPerMTok: 3,
          outputUsdPerMTok: 15,
          origin: 'sync',
          source: 'https://models.dev',
        },
        held: {
          rates: { inputUsdPerMTok: 9, outputUsdPerMTok: 45 },
          source: 'https://models.dev',
          at: '2026-12-26T10:00:00.000Z',
          kept: false,
        } as object | null,
        priceCheckedAt: '2026-12-26T10:00:00.000Z',
        agents: [],
      },
    ],
    prices: {
      auto: true,
      refreshing: false,
      fetchedAt: '2026-12-26T10:00:00.000Z',
      lastError: null,
    },
  };
  const calls: string[] = [];
  // The stack has no runner that reaches models.dev, so the held price and the sync are replies here.
  await page.route('**/api/v1/models', (r) =>
    r.request().method() === 'GET' ? r.fulfill({ json: view }) : r.continue(),
  );
  await page.route('**/api/v1/models/**', (r) => {
    const req = r.request();
    if (req.method() === 'GET') return r.continue();
    calls.push(`${req.method()} ${new URL(req.url()).pathname.split('/').pop()} ${req.postData()}`);
    if (req.method() === 'DELETE') view.models = [];
    else if (view.models[0]) view.models[0].held = null;
    return r.fulfill({ json: { ok: true } });
  });
  await page.reload();
  await expect(row(page, id)).toContainText('Added by a run');
  const held = page.getByTestId('held-price');
  await expect(held).toContainText('$9.00 / $45.00, now $3.00 / $15.00');
  await held.getByRole('button', { name: 'Use new price' }).click();
  await expect(held).toBeHidden();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect.poll(() => calls.length).toBe(2);
  await page.getByRole('button', { name: `Remove ${id}` }).click();
  await expect(row(page, id)).toBeHidden();
  expect(calls[0]).toBe('POST price {"action":"use_new"}');
  expect(calls[1]).toMatch(/^POST sync/);
  expect(calls[2]).toMatch(/^DELETE/);
});

test('Add model searches every provider; Remove takes it off again (#204)', async ({ page }) => {
  await open(page, '/settings/models', 'My models');
  await page.getByRole('button', { name: 'Add model' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add model' });
  await dialog.getByPlaceholder('Search all models…').fill('gpt');
  const option = dialog.getByRole('option').first();
  await expect(option).toContainText('OpenAI');
  const id = (await option.getAttribute('data-value'))!.replace('openai/', '');
  await option.click();
  await expect(dialog).toBeHidden();
  const added = page
    .getByTestId('my-model')
    .filter({ has: page.getByText(id, { exact: true }) })
    .first();
  await expect(added).toContainText('OpenAI');
  await added.getByRole('button', { name: /^Remove/ }).click();
  await expect(page.getByText('Model removed')).toBeVisible();
  await expect(added).toBeHidden();
});
