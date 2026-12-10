import { test, expect, type Page } from '@playwright/test';
import { signIn } from './sign-in';

// A fake recognizer: it hears window.said and sends it when stopped, like a real final result.
const fakeRecognition = () => {
  Object.assign(window, { said: '', starts: 0 });
  class FakeRecognition {
    onresult: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    start() {
      (window as unknown as { starts: number }).starts += 1;
    }
    stop() {
      const said = (window as unknown as { said: string }).said;
      this.onresult?.({ results: [[{ transcript: said }]] });
      this.onend?.();
    }
  }
  Object.assign(window, { webkitSpeechRecognition: FakeRecognition });
};

async function open(page: Page, withRecognition: boolean) {
  await page.addInitScript(() => {
    // Chromium ships a real recognizer; remove it so only the fake (or nothing) is present.
    const w = window as unknown as Record<string, unknown>;
    delete w.SpeechRecognition;
    delete w.webkitSpeechRecognition;
  });
  if (withRecognition) await page.addInitScript(fakeRecognition);
  const sent: string[] = [];
  await page.route('**/api/v1/ceo/messages', (route) => {
    sent.push(route.request().url());
    return route.fulfill({ json: {} });
  });
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
  return sent;
}

const say = (page: Page, text: string) =>
  page.evaluate((t) => Object.assign(window, { said: t }), text);

test('holding the mic records; releasing fills the command bar and sends nothing', async ({
  page,
}) => {
  const sent = await open(page, true);
  const mic = page.getByRole('button', { name: 'Hold to talk (Alt+V)' });
  const input = page.getByLabel('Task for the agent');
  await say(page, 'ship dark mode');
  await mic.hover();
  await page.mouse.down();
  await expect(page.getByText('Listening…')).toBeVisible();
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.up();
  await expect(input).toHaveValue('ship dark mode');
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
  expect(sent).toEqual([]);
});

test('holding Space in the empty command bar dictates without typing spaces', async ({ page }) => {
  const sent = await open(page, true);
  const input = page.getByLabel('Task for the agent');
  await say(page, 'check the build');
  await input.focus();
  await page.keyboard.down(' ');
  await expect(page.getByText('Listening…')).toBeVisible();
  await page.keyboard.up(' ');
  await expect(input).toHaveValue('check the build');
  // Space in a non-empty field types as usual.
  await page.keyboard.press(' ');
  await expect(input).toHaveValue('check the build ');
  expect(await page.evaluate(() => (window as unknown as { starts: number }).starts)).toBe(1);
  expect(sent).toEqual([]);
});

test('without speech recognition the mic is disabled and says why', async ({ page }) => {
  await open(page, false);
  await expect(page.getByRole('button', { name: 'Hold to talk (Alt+V)' })).toBeDisabled();
  await expect(page.getByText('Voice input needs Chrome, Edge or Safari.')).toBeVisible();
});
