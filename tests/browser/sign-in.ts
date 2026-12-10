import { test, expect, type Page } from '@playwright/test';
import { signIn as apiSignIn, testAccount } from '../../scripts/sign-in.mjs';

/**
 * Signs the page in with the test account (#135); the shared helper sets the account up on a
 * fresh database. A blank page gets the session cookie; a page showing the sign-in screen signs in
 * through the form, which costs no reload.
 */
export async function signIn(page: Page) {
  const baseURL = test.info().project.use.baseURL!;
  const { cookie } = await apiSignIn(baseURL);
  if (page.url() === 'about:blank') {
    const at = cookie.indexOf('=');
    await page
      .context()
      .addCookies([{ name: cookie.slice(0, at), value: cookie.slice(at + 1), url: baseURL }]);
    return;
  }
  const open = page.getByRole('button', { name: 'Open workspace' });
  const setup = page.getByRole('button', { name: 'Create account' });
  await expect(open.or(setup)).toBeVisible();
  // The page loaded before apiSignIn created the account.
  if (await setup.isVisible()) await page.reload();
  const { username, password } = testAccount();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await open.click();
}
