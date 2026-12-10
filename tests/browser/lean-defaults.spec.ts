import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

test('a skill made available to all agents shows on new agents and can be turned off per agent', async ({
  page,
}) => {
  const slug = `e2e-global-${Date.now().toString(36)}`;
  await page.goto('/skills');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Skills & Plugins' })).toBeVisible();
  const content = `---\nname: ${slug}\ndescription: Global fixture\n---\nBody`;
  const skill = await (await page.request.post('/api/v1/skills', { data: { content } })).json();
  try {
    await page.reload();
    await page.getByRole('heading', { name: slug }).click();
    const global = page.getByRole('switch', { name: `Available to all agents: ${slug}` });
    await expect(global).not.toBeChecked();
    // Controlled by the saved row, so the switch flips once the PUT is back.
    await global.click();
    await expect(global).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.locator('.skill-card', { hasText: slug })).toContainText('All agents');

    await page.goto('/agents');
    await page.getByRole('button', { name: 'New agent' }).click();
    const drawer = page.getByRole('dialog');
    const chip = drawer
      .getByRole('group', { name: 'Skills' })
      .getByRole('button', { name: `${slug} · all agents` });
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await drawer.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    await page.request.put(`/api/v1/skills/${skill.id}/global`, { data: { global: false } });
  }
});

test('MCP tool search mode is saved in Policies', async ({ page }) => {
  await page.goto('/settings/policies');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Policies', exact: true })).toBeVisible();
  const select = page.getByLabel('MCP tool search (Claude agents with MCP access)');
  try {
    await choose(select, 'off');
    await expect(page.getByText('Tool search updated')).toBeVisible();
    await page.reload();
    await expect(select).toHaveAttribute('data-value', 'off');
  } finally {
    await page.request.put('/api/v1/settings/agents', { data: { toolSearch: 'auto' } });
  }
});

test('the agent editor says No runs yet for an agent that never ran', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/agents');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
  const name = `Ctx ${Date.now().toString(36)}`;
  const made = await page.request.post('/api/v1/agents', { data: { name, runtime: 'claude' } });
  expect(made.ok(), await made.text()).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: 'Departments', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page
    .getByRole('region', { name: `Agent ${name}` })
    .getByRole('button', { name: 'Edit' })
    .click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByTestId('context-cost')).toHaveText('Context per run: No runs yet');
  page.once('dialog', (d) => void d.accept());
  await drawer.getByRole('button', { name: 'Retire agent' }).click();
});
