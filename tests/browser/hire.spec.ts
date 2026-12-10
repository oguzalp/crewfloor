import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

test.beforeEach(async ({ page }) => {
  await page.goto('/agents');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
  // Card tests use the department columns; the reporting-line tree has its own test.
  await page.getByRole('button', { name: 'Departments', exact: true }).click();
});

const suffix = () => Date.now().toString(36).slice(-5);

test('hire a department pack, then save an agent as a template and hire from it', async ({
  page,
}) => {
  const dialog = page.getByRole('dialog');
  const [agentName, leadName] = ['Sup ' + suffix(), 'Lead ' + suffix()];

  await page.getByRole('button', { name: 'Hire from a template' }).click();
  await choose(dialog.getByLabel('Template'), 'pack:support');
  await expect(dialog.getByText('Creates the Support department if missing.')).toBeVisible();
  await dialog.getByLabel('Name of Support', { exact: true }).fill(agentName);
  await dialog.getByLabel('Name of Support lead').fill(leadName);
  await dialog.getByRole('button', { name: 'Hire 2 agents' }).click();
  await expect(dialog).toBeHidden();
  const support = page.getByRole('region', { name: 'Support' });
  await expect(support.getByText(agentName)).toBeVisible();
  await expect(support.getByText(leadName)).toBeVisible();

  // A taken name is proposed with a number, and a collision refuses the whole hire.
  await page.getByRole('button', { name: 'Hire from a template' }).click();
  await choose(dialog.getByLabel('Template'), 'template:support');
  await expect(dialog.getByLabel('Name of Support', { exact: true })).not.toHaveValue(agentName);
  await dialog.getByLabel('Name of Support', { exact: true }).fill(agentName.toLowerCase());
  await dialog.getByRole('button', { name: 'Hire agent' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    `Another agent is already called ${agentName.toLowerCase()}`,
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  const templateName = 'Lead tpl ' + suffix();
  await page.getByRole('button', { name: new RegExp(`^${leadName}`) }).click();
  await page
    .getByRole('region', { name: `Agent ${leadName}` })
    .getByRole('button', { name: 'Save as template' })
    .click();
  await dialog.getByLabel('Template name').fill(templateName);
  await dialog.getByRole('button', { name: 'Save template' }).click();
  await expect(dialog).toBeHidden();

  const copyName = 'Copy ' + suffix();
  await page.getByRole('button', { name: 'Hire from a template' }).click();
  await choose(dialog.getByLabel('Template'), { label: templateName });
  await dialog.getByLabel(`Name of ${templateName}`).fill(copyName);
  await dialog.getByRole('button', { name: 'Hire agent' }).click();
  await expect(dialog).toBeHidden();
  await expect(support.getByText(copyName)).toBeVisible();
  const state = await (await page.request.get('/api/v1/state')).json();
  const [lead, copy] = [leadName, copyName].map((n) =>
    state.agents.find((a: { name: string }) => a.name === n),
  );
  expect(copy).toMatchObject({
    role: lead.role,
    model: lead.model,
    departmentId: lead.departmentId,
  });
});
