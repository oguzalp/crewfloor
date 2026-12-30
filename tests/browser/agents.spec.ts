import { test, expect, type Page } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

test.beforeEach(async ({ page }) => {
  await page.goto('/agents');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
  // Card tests use the department columns; the reporting-line tree has its own test.
  await page.getByRole('button', { name: 'Departments', exact: true }).click();
});

const card = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name}`) });
const panel = (page: Page, name: string) => page.getByRole('region', { name: `Agent ${name}` });
/** A card opens the agent panel; its Edit opens the editor. */
const edit = async (page: Page, name: string) => {
  await card(page, name).click();
  await panel(page, name).getByRole('button', { name: 'Edit' }).click();
};

test('create from a template, edit, refuse a duplicate name, and retire', async ({ page }) => {
  const name = 'Dev ' + Date.now().toString(36).slice(-6);
  const drawer = page.getByRole('dialog');

  await page.getByRole('button', { name: 'New agent' }).click();
  await choose(drawer.getByLabel('Template'), 'developer');
  await drawer.getByLabel(/^Name/).fill(name);
  await expect(drawer.getByLabel('Role', { exact: true })).toHaveValue('Developer');
  await drawer.getByRole('button', { name: 'Create agent' }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('region', { name: 'Engineering' }).getByText(name)).toBeVisible();

  await edit(page, name);
  // Not in My models yet, so it takes a search (#204).
  await drawer.getByLabel(/^Model/).click();
  await drawer.getByPlaceholder('Search all models…').fill('op');
  await drawer.locator('[role="option"][data-value="opus"]').click();
  await drawer.getByRole('group', { name: 'Push branch' }).getByText('Ask').click();
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(drawer).toBeHidden();
  await edit(page, name);
  await expect(drawer.getByLabel(/^Model/)).toHaveText('opus');
  await expect(
    drawer.getByRole('group', { name: 'Push branch' }).getByRole('radio', { name: 'Ask' }),
  ).toBeChecked();
  await drawer.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'New agent' }).click();
  await drawer.getByLabel(/^Name/).fill(name.toLowerCase());
  await drawer.getByRole('button', { name: 'Create agent' }).click();
  await expect(
    drawer.getByText(`Another agent is already called ${name.toLowerCase()}`),
  ).toBeVisible();
  await drawer.getByLabel(/^Name/).fill(name + 'b');
  await drawer.getByLabel(/^Monthly limit/).fill('1');
  await drawer.getByLabel(/^Per-run cap/).fill('2');
  await drawer.getByRole('button', { name: 'Create agent' }).click();
  await expect(drawer.getByRole('alert')).toHaveText(
    'The run cap cannot exceed the monthly budget',
  );
  await drawer.getByRole('button', { name: 'Cancel' }).click();

  await edit(page, name);
  page.once('dialog', (dialog) => dialog.accept());
  await drawer.getByRole('button', { name: 'Retire agent' }).click();
  await expect(drawer).toBeHidden();
  await expect(card(page, name)).toHaveCount(0);
  await page.getByLabel('Show retired').check();
  await expect(card(page, name)).toContainText('Retired');
});

test('pin a skill to a revision in the editor', async ({ page }) => {
  const slug = 'pin-fixture-' + Date.now();
  const content = `---\nname: ${slug}\ndescription: Pin browser fixture\n---\nFirst`;
  const skill = await (await page.request.post('/api/v1/skills', { data: { content } })).json();
  await page.request.put(`/api/v1/skills/${skill.id}`, {
    data: { content: content.replace('First', 'Second'), revision: 1 },
  });
  const name = 'Pin ' + Date.now().toString(36).slice(-6);
  const drawer = page.getByRole('dialog');
  await page.reload();
  await page.getByRole('button', { name: 'New agent' }).click();
  await drawer.getByLabel(/^Name/).fill(name);
  await drawer.getByRole('group', { name: 'Skills' }).getByRole('button', { name: slug }).click();
  await expect(drawer.getByLabel(`Revision of ${slug}`)).toHaveAttribute('data-value', '');
  await choose(drawer.getByLabel(`Revision of ${slug}`), '1');
  await drawer.getByRole('button', { name: 'Create agent' }).click();
  await expect(drawer).toBeHidden();

  await edit(page, name);
  await expect(drawer.getByLabel(`Revision of ${slug}`)).toHaveAttribute('data-value', '1');
});

test('pause a department from the org chart; its agent card shows Paused until Resume', async ({
  page,
}) => {
  const name = 'Hold ' + Date.now().toString(36).slice(-6);
  const drawer = page.getByRole('dialog');
  await page.getByRole('button', { name: 'New agent' }).click();
  await choose(drawer.getByLabel('Template'), 'developer');
  await drawer.getByLabel(/^Name/).fill(name);
  await drawer.getByRole('button', { name: 'Create agent' }).click();
  await expect(drawer).toBeHidden();
  const engineering = page.getByRole('region', { name: 'Engineering' });
  const departmentId = (await (await page.request.get('/api/v1/state')).json()).departments.find(
    (d: any) => d.name === 'Engineering',
  ).id;

  try {
    await engineering.getByRole('button', { name: 'Pause Engineering' }).click();
    await expect(card(page, name)).toContainText('Paused');
    await edit(page, name);
    await expect(drawer.getByText('Paused by department')).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Resume' })).toBeDisabled();
    await drawer.getByRole('button', { name: 'Cancel' }).click();

    await engineering.getByRole('button', { name: 'Resume Engineering' }).click();
    await expect(card(page, name)).not.toContainText('Paused');
    await expect(engineering.getByRole('button', { name: 'Pause Engineering' })).toBeVisible();
  } finally {
    await page.request.post('/api/v1/kill-switch', {
      data: { scope: 'department', id: departmentId, action: 'resume' },
    });
  }
});

test('launch with an agent from the dialog, and an @Name task from the command bar', async ({
  page,
}) => {
  const name = 'Launch ' + Date.now().toString(36).slice(-6);
  const project = await (
    await page.request.post('/api/v1/projects', {
      data: { name: 'Agent launch fixture', path: `${process.cwd()}/test-results/${name}` },
    })
  ).json();
  const agent = await (
    await page.request.post('/api/v1/agents', { data: { name, runtime: 'codex' } })
  ).json();
  // A paused agent's run stays queued, so no runner ever executes this fixture.
  await page.request.post('/api/v1/kill-switch', {
    data: { scope: 'agent', id: agent.id, action: 'pause' },
  });
  await page.evaluate((id) => localStorage.setItem('am-selected-project', id), project.id);
  await page.goto('/office');
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
  await expect(page.getByLabel('Task for the agent')).toBeVisible();
  const dialog = page.getByRole('dialog');

  // `@Name` creates the task at once, without a CEO run (#51).
  await page
    .getByLabel('Task for the agent')
    .fill(`@${name.toLowerCase()} check the build fixture; do not execute`);
  const sent = page.waitForResponse((r) => r.url().endsWith('/api/v1/ceo/messages'));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const { plan } = await (await sent).json();
  try {
    expect(plan.tasks[0]).toMatchObject({ agentOrRole: agent.id });
    await expect(page.getByText(`Task created for ${name}`)).toBeVisible();
  } finally {
    await page.request.post(`/api/v1/runs/${plan.created[0].runId}/cancel`);
  }

  await page.getByRole('link', { name: 'Runs' }).click();
  await page.getByRole('button', { name: 'Launch agent', exact: true }).click();
  await choose(dialog.getByRole('combobox', { name: 'Agent', exact: true }), agent.id);
  await expect(dialog.getByRole('combobox', { name: 'Provider', exact: true })).toHaveCount(0);
  // The top bar's project counts; the dialog only names it.
  await expect(dialog.getByLabel('Project', { exact: true })).toHaveText('Agent launch fixture');
  const prompt = `Agent launch ${name} fixture; do not execute`;
  await dialog.getByLabel('What should the agent do?').fill(prompt);
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/runs') && r.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Launch agent', exact: true }).click();
  const run = await (await created).json();
  try {
    expect(run).toMatchObject({ agentId: agent.id, provider: 'codex', prompt });
    await expect(dialog).toBeHidden();
  } finally {
    await page.request.post(`/api/v1/runs/${run.id}/cancel`);
  }
});

test('a card opens the agent panel; Pause and Resume round trip, Give a task preselects it', async ({
  page,
}) => {
  const name = 'Panel ' + Date.now().toString(36).slice(-6);
  const agent = await (
    await page.request.post('/api/v1/agents', {
      data: { name, role: 'Reviewer', runtime: 'codex', budgetMonthlyUsd: 10 },
    })
  ).json();
  await page.reload();
  await expect(page.getByText('No agent selected')).toBeHidden();
  await page.getByRole('tab', { name: 'Agent', exact: true }).click();
  await expect(page.getByText('No agent selected')).toBeVisible();

  await card(page, name).click();
  const details = panel(page, name);
  await expect(details.getByRole('heading', { name })).toBeVisible();
  await expect(details.getByText('Reviewer ·')).toBeVisible();
  await expect(details.getByText('Codex CLI')).toBeVisible();
  await expect(details.getByText('$0.00 / $10.00')).toBeVisible();
  await expect(details.getByText('No runs yet.')).toBeVisible();

  try {
    const paused = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/kill-switch') && r.request().method() === 'POST',
    );
    await details.getByRole('button', { name: `Pause ${name}` }).click();
    expect((await paused).request().postDataJSON()).toEqual({
      scope: 'agent',
      id: agent.id,
      action: 'pause',
    });
    await expect(details.getByText('Paused', { exact: true }).first()).toBeVisible();
    await expect(card(page, name)).toContainText('Paused');

    await details.getByRole('button', { name: `Resume ${name}` }).click();
    await expect(details.getByRole('button', { name: `Pause ${name}` })).toBeVisible();
    await expect(card(page, name)).not.toContainText('Paused');
  } finally {
    await page.request.post('/api/v1/kill-switch', {
      data: { scope: 'agent', id: agent.id, action: 'resume' },
    });
  }

  await details.getByRole('button', { name: 'Give a task' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox', { name: 'Agent', exact: true })).toHaveAttribute(
    'data-value',
    agent.id,
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await details.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('dialog').getByLabel(/^Name/)).toHaveValue(name);
});

test('the reporting-line tree draws a manager above its report and a node opens the panel (#189)', async ({
  page,
}) => {
  const tag = Date.now().toString(36).slice(-6);
  const [lead, report] = [`Lead ${tag}`, `Report ${tag}`];
  const drawer = page.getByRole('dialog');
  for (const name of [lead, report]) {
    await page.getByRole('button', { name: 'New agent' }).click();
    await choose(drawer.getByLabel('Template'), 'developer');
    await drawer.getByLabel(/^Name/).fill(name);
    if (name === report) await choose(drawer.getByLabel('Reports to'), { label: lead });
    await drawer.getByRole('button', { name: 'Create agent' }).click();
    await expect(drawer).toBeHidden();
  }

  await page.getByRole('button', { name: 'Reporting lines' }).click();
  await page.getByPlaceholder('Search agents, prompts, or providers…').fill(tag);
  const tree = page.getByRole('figure', { name: 'Reporting lines' });
  const leadNode = tree.getByRole('button', { name: new RegExp(`^${lead}`) });
  const reportNode = tree.getByRole('button', { name: new RegExp(`^${report}`) });
  await expect(tree.getByRole('button', { name: 'You' })).toBeVisible();
  await expect(leadNode).toBeVisible();
  await expect(reportNode).toBeVisible();
  expect((await reportNode.boundingBox())!.y).toBeGreaterThan((await leadNode.boundingBox())!.y);
  await expect(tree.locator('.react-flow__edge')).toHaveCount(2);

  // Cards carry their own size: without it React Flow can leave them hidden after a live update.
  await expect(tree.locator('.react-flow__node').first()).toHaveAttribute('style', /width: 224px/);

  await reportNode.click();
  await expect(page.getByRole('region', { name: `Agent ${report}` })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Reporting lines' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('an agent limited to a project is offered only there', async ({ page }) => {
  const tag = Date.now().toString(36).slice(-6);
  const name = `Lim ${tag}`;
  const [home, elsewhere] = [`Home ${tag}`, `Elsewhere ${tag}`];
  for (const project of [home, elsewhere]) {
    const made = await page.request.post('/api/v1/projects', {
      data: { name: project, path: `${process.cwd()}/test-results/${project}` },
    });
    expect(made.ok()).toBeTruthy();
  }
  const agent = await page.request.post('/api/v1/agents', {
    data: { name, role: `Limited ${tag}`, runtime: 'codex' },
  });
  expect(agent.ok()).toBeTruthy();
  await page.reload();

  const drawer = page.getByRole('dialog');
  await edit(page, name);
  await expect(drawer.getByText('Works in all projects.')).toBeVisible();
  await drawer.getByRole('group', { name: 'Projects' }).getByRole('button', { name: home }).click();
  await expect(drawer.getByText('Works only in the chosen projects.')).toBeVisible();
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(drawer).toBeHidden();

  const offered = async (project: string) => {
    await page.goto('/chat');
    await choose(page.getByRole('main').getByLabel('Project', { exact: true }), { label: project });
    await page.getByRole('main').getByLabel('Agent', { exact: true }).click();
    await expect(page.getByRole('listbox')).toBeVisible();
    return page.getByRole('option', { name, exact: true }).count();
  };
  expect(await offered(home)).toBe(1);
  expect(await offered(elsewhere)).toBe(0);
});
