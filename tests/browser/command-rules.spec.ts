import { test, expect, type Page } from '@playwright/test';
import { signIn } from './sign-in';

const open = async (page: Page, path: string, heading: string) => {
  await page.goto(path);
  const login = page.getByRole('button', { name: 'Open workspace' });
  const title = page.getByRole('heading', { name: heading, exact: true });
  await expect(title.or(login)).toBeVisible();
  if (await login.isVisible()) await signIn(page);
  await expect(title).toBeVisible();
};
const policiesOf = (page: Page) =>
  page.locator('section', { has: page.getByRole('heading', { name: 'Policies' }) });

test('default command rules start a new Claude agent; rules save and Block disables them (#26)', async ({
  page,
}) => {
  await open(page, '/settings/policies', 'Policies');
  const policies = policiesOf(page);
  await policies.getByLabel('Always allow commands').fill('pnpm test:*\ngit diff:*');
  await policies.getByRole('button', { name: 'Save command rules' }).click();
  await expect(page.getByText('Command rules saved')).toBeVisible();

  const name = 'Rules ' + Date.now().toString(36).slice(-6);
  await open(page, '/agents', 'Agents');
  await page.getByRole('button', { name: 'New agent' }).click();
  const drawer = page.getByRole('dialog');
  const allow = drawer.getByLabel('Always allow commands');
  const deny = drawer.getByLabel('Never allow commands');
  await expect(allow).toHaveValue('pnpm test:*\ngit diff:*');
  await deny.fill('sf:*');
  await drawer.getByLabel(/^Name/).fill(name);
  await drawer.getByRole('button', { name: 'Create agent' }).click();
  await expect(drawer).toBeHidden();

  const { agents } = await (await page.request.get('/api/v1/state')).json();
  const saved = agents.find((a: { name: string }) => a.name === name);
  expect(saved.commandRules).toEqual({ allow: ['pnpm test:*', 'git diff:*'], deny: ['sf:*'] });

  await page
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .first()
    .click();
  await page
    .getByRole('region', { name: `Agent ${name}` })
    .getByRole('button', { name: 'Edit' })
    .click();
  await expect(deny).toHaveValue('sf:*');
  await drawer.getByRole('group', { name: 'Run commands' }).getByText('Block').click();
  await expect(allow).toBeDisabled();
  await expect(drawer.getByText('these rules are ignored')).toBeVisible();
  await drawer.getByRole('button', { name: 'Cancel' }).click();

  // Leave the workspace as it was.
  await open(page, '/settings/policies', 'Policies');
  await policies.getByLabel('Always allow commands').fill('');
  await policies.getByRole('button', { name: 'Save command rules' }).click();
  await expect(page.getByText('Command rules saved')).toBeVisible();
});
