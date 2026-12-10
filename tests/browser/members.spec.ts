import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

test('owner invites a viewer; the viewer joins, sees the office and is refused a setting (#66)', async ({
  page,
  browser,
  baseURL,
}) => {
  const username = `e2e-viewer-${Date.now().toString(36)}`;
  const password = 'e2e viewer password';
  await page.goto('about:blank');
  await signIn(page);
  await page.goto('/settings/members');
  await expect(page.getByRole('heading', { name: 'Members', exact: true })).toBeVisible({
    timeout: 60000,
  });
  await expect(page.getByRole('link', { name: 'Audit log' })).toBeVisible();

  const viewer = await browser.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL! } });
  try {
    await page.getByRole('button', { name: 'Invite member' }).click();
    await choose(page.getByRole('dialog').getByLabel('Role'), 'viewer');
    await page.getByRole('button', { name: 'Create link' }).click();
    const shown = page.getByRole('dialog', { name: 'Invite link for a new viewer' });
    const link = await shown.getByRole('textbox', { name: 'Invite link' }).inputValue();
    expect(link).toMatch(/\/invite\/[\w-]{43}$/);
    await shown.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('invite-row')).not.toHaveCount(0);

    const second = await viewer.newPage();
    await second.goto(new URL(link).pathname);
    await expect(second.getByText('You were invited as viewer')).toBeVisible({ timeout: 60000 });
    await second.getByLabel('Username').fill(username);
    await second.getByLabel('Password', { exact: true }).fill(password);
    await second.getByLabel('Repeat password').fill(password);
    await second.getByRole('button', { name: 'Join workspace' }).click();
    await expect(second.getByRole('heading', { name: 'Office', exact: true })).toBeVisible({
      timeout: 60000,
    });

    await second.goto('/settings/policies');
    await expect(second.getByRole('heading', { name: 'Policies', exact: true })).toBeVisible();
    await expect(second.getByRole('link', { name: 'Members' })).toBeHidden();
    await expect(second.getByRole('link', { name: 'Audit log' })).toBeHidden();
    await second.getByRole('button', { name: 'Save defaults' }).click();
    await expect(second.getByText('Your role (viewer) cannot do this')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('member-row').filter({ hasText: username })).toContainText(
      'viewer',
    );
  } finally {
    // The suite shares one account: leave only it behind.
    const members = await (await page.request.get('/api/v1/members')).json();
    for (const m of members as { id: string; username: string }[])
      if (m.username === username) await page.request.delete(`/api/v1/members/${m.id}`);
    const invites = await (await page.request.get('/api/v1/invites')).json();
    for (const i of invites as { id: string }[])
      await page.request.delete(`/api/v1/invites/${i.id}`);
    await viewer.close();
  }
});
