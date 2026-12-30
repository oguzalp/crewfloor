import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

test('the command bar wraps, grows and sends on Enter but not on Shift+Enter', async ({ page }) => {
  const sent: string[] = [];
  await page.route('**/api/v1/ceo/messages', (route) => {
    sent.push(route.request().postDataJSON().message);
    return route.fulfill({ json: {} });
  });
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
  const bar = page.getByLabel('Task for the agent');
  const height = async () => (await bar.boundingBox())!.height;
  const oneLine = await height();

  await bar.pressSequentially('Ship dark mode');
  await bar.press('Shift+Enter');
  await bar.pressSequentially('Then write a release note');
  await expect(bar).toHaveValue('Ship dark mode\nThen write a release note');
  expect(sent).toEqual([]);
  const twoLines = await height();
  expect(twoLines).toBeGreaterThan(oneLine);

  await bar.press('Enter');
  await expect(bar).toHaveValue('');
  expect(sent).toEqual(['Ship dark mode\nThen write a release note']);
  expect(await height()).toBe(oneLine);

  // Long text without a line break wraps, and the bar stops growing at its limit.
  await bar.fill('a long task '.repeat(40));
  expect(await height()).toBeGreaterThan(twoLines);
  await bar.fill('a long task '.repeat(900));
  expect(await height()).toBe(page.viewportSize()!.height / 2);
  await expect(page.getByRole('button', { name: 'Send' })).toBeInViewport();
});

test('the message box in Chat grows with its text and shrinks again', async ({ page }) => {
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
  await page.goto('/chat');
  const message = page.getByRole('form', { name: 'Composer' }).getByLabel('Message');
  const box = () =>
    message.evaluate((el) => ({
      height: el.clientHeight,
      hidden: el.scrollHeight - el.clientHeight,
    }));
  await expect(message).toBeVisible();
  const empty = await box();

  await message.fill(Array.from({ length: 10 }, (_, i) => `Line ${i + 1}`).join('\n'));
  const ten = await box();
  expect(ten.height).toBeGreaterThan(empty.height);
  expect(ten.hidden).toBe(0);
  await message.fill('');
  expect((await box()).height).toBe(empty.height);
});
