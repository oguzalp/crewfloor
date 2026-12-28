import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { choose } from './select';
import { signIn } from './sign-in';
import { tasksMenu } from './tasks-page';

const env = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';

const post = async (page: Page, url: string, data: object, headers = {}) => {
  const response = await page.request.post(`/api/v1${url}`, { data, headers });
  expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
  return response.json();
};

/**
 * A GitHub source fed one sync page the way the runner reports it (no tracker call), and an
 * enabled one-step workflow whose role no agent has, so a started item waits instead of running.
 */
async function fixtures(page: Page, suffix: string) {
  const project = await post(page, '/projects', {
    name: `Batch project ${suffix}`,
    path: `${process.cwd()}/test-results/batch-${suffix}`,
  });
  const connection = await post(page, '/connections', {
    name: `Batch GitHub ${suffix}`,
    kind: 'github_token',
    credentialRef: `CREWFLOOR_E2E_MISSING_${suffix.toUpperCase()}`,
  });
  const source = await post(page, '/task-sources', {
    name: `Batch source ${suffix}`,
    kind: 'github',
    connectionId: connection.id,
    config: { owner: 'octocat', repo: `batch-${suffix}`, milestone: 4 },
  });
  const issue = (n: number, extra: object = {}) => ({
    externalId: String(n),
    url: `https://github.com/octocat/batch-${suffix}/issues/${n}`,
    title: `Batch issue ${n} ${suffix}`,
    description: '',
    status: 'new',
    labels: [],
    milestone: 4,
    ...extra,
  });
  await post(
    page,
    `/runner/task-sources/${source.id}/sync`,
    {
      tasks: [
        issue(2, { description: 'Depends on #3' }),
        issue(3),
        issue(5, { labels: ['manual'] }),
      ],
      cursor: null,
      done: true,
    },
    { Authorization: `Bearer ${runnerToken}` },
  );
  const workflow = await post(page, '/workflows', {
    name: `Batch workflow ${suffix}`,
    projectId: project.id,
    steps: [
      {
        name: 'Develop',
        targetKind: 'role',
        target: `Nobody ${suffix}`,
        promptTemplate: 'Batch fixture; do not execute',
        transition: { on_complete: { end: true } },
      },
    ],
  });
  await post(page, `/workflows/${workflow.id}/enable`, {});
  return { project, source, workflow };
}

test('Run backlog previews the order and skips, starts a batch, and the strip pauses and cancels it', async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  const { project, source, workflow } = await fixtures(page, suffix);
  await page.reload();

  await tasksMenu(page, 'Run backlog');
  const dialog = page.getByRole('dialog', { name: 'Run backlog' });
  await choose(dialog.getByLabel('Task source', { exact: true }), { label: source.name });
  await dialog.getByLabel('Milestone number').fill('4');
  await choose(dialog.getByLabel('Project', { exact: true }), { label: project.name });
  await choose(dialog.getByLabel('Workflow', { exact: true }), { label: workflow.name });
  await dialog.getByLabel('Parallel limit').fill('1');
  // #106: hold labels start from the setting (none on a fresh install); this batch names its own.
  await dialog.getByLabel('Hold labels').fill('manual, on-hold');
  await dialog.getByRole('button', { name: 'Preview' }).click();

  // #2 depends on #3, so #3 comes first; #5 is labelled manual.
  const order = dialog.getByRole('list', { name: 'Start order' }).getByRole('listitem');
  await expect(order).toHaveText([`#3 Batch issue 3 ${suffix}`, `#2 Batch issue 2 ${suffix}`]);
  await expect(dialog.getByRole('list', { name: 'Skipped' })).toHaveText(
    `#5 Batch issue 5 ${suffix}: labelled manual or on-hold`,
  );
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog).toBeHidden();

  // #226: above the board it is one line; the Goals view has the rest.
  await page.getByRole('group', { name: 'Goal and backlog runs' }).getByRole('button').click();
  const strip = page.getByRole('article', { name: `Batch ${source.name} · milestone 4` });
  await expect(strip.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(strip).toContainText('0/2 done');
  await strip.getByRole('button', { name: 'Pause' }).click();
  await expect(strip).toContainText('paused');
  await expect(strip).toContainText('Batch paused');
  await strip.getByRole('button', { name: 'Resume' }).click();
  await expect(strip.getByRole('button', { name: 'Pause' })).toBeVisible();
  await strip.getByRole('button', { name: 'Cancel batch' }).click();
  // A cancelled batch folds into "past batches" and keeps its final counts; the queued #2 is skipped.
  await expect(strip).toBeHidden();
  const past = page.getByRole('button', { name: /past batch/ });
  await expect(past).toHaveAttribute('aria-expanded', 'false');
  await past.click();
  await expect(strip).toContainText('cancelled');
  await expect(strip).toContainText('0/1 done');
  // An ended batch offers only Delete; deleting it removes the record, not its tasks.
  await expect(strip.getByRole('button')).toHaveCount(1);
  await strip.getByRole('button', { name: `Delete batch ${source.name} · milestone 4` }).click();
  await expect(strip).toHaveCount(0);
  await post(page, `/workflows/${workflow.id}/disable`, {});
});

test('#65: a rolling batch says so in the preview and on the strip', async ({ page }) => {
  const suffix = `r${Date.now().toString(36)}`;
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  const { project, source, workflow } = await fixtures(page, suffix);
  await page.reload();

  await tasksMenu(page, 'Run backlog');
  const dialog = page.getByRole('dialog', { name: 'Run backlog' });
  await choose(dialog.getByLabel('Task source', { exact: true }), { label: source.name });
  await dialog.getByLabel('Milestone number').fill('4');
  await choose(dialog.getByLabel('Project', { exact: true }), { label: project.name });
  await choose(dialog.getByLabel('Workflow', { exact: true }), { label: workflow.name });
  await dialog.getByLabel('Keep picking up new tasks that match').check();
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog).toContainText('new matching tasks join as they arrive');
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog).toBeHidden();

  // #226: above the board it is one line; the Goals view has the rest.
  await page.getByRole('group', { name: 'Goal and backlog runs' }).getByRole('button').click();
  const strip = page.getByRole('article', { name: `Batch ${source.name} · milestone 4` });
  await expect(strip).toContainText('Rolling');
  await strip.getByRole('button', { name: 'Cancel batch' }).click();
  await expect(strip).toBeHidden();
  await post(page, `/workflows/${workflow.id}/disable`, {});
});

test('#70: a local task with a label runs through Run backlog over the local source', async ({
  page,
}) => {
  const suffix = `l${Date.now().toString(36)}`;
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  const { project, workflow } = await fixtures(page, suffix);
  await post(page, '/tasks', { title: `Local labelled ${suffix}`, labels: [`ready-${suffix}`] });
  await post(page, '/tasks', { title: `Local plain ${suffix}` });
  await page.reload();

  await tasksMenu(page, 'Run backlog');
  const dialog = page.getByRole('dialog', { name: 'Run backlog' });
  await choose(dialog.getByLabel('Task source', { exact: true }), { label: 'Local' });
  await expect(dialog.getByLabel('Milestone number')).toHaveCount(0);
  await dialog.getByLabel('Label', { exact: true }).fill(`ready-${suffix}`);
  await choose(dialog.getByLabel('Project', { exact: true }), { label: project.name });
  await choose(dialog.getByLabel('Workflow', { exact: true }), { label: workflow.name });
  await dialog.getByRole('button', { name: 'Preview' }).click();
  const order = dialog.getByRole('list', { name: 'Start order' }).getByRole('listitem');
  await expect(order).toHaveCount(1);
  await expect(order).toContainText(`Local labelled ${suffix}`);
  await dialog.getByRole('button', { name: 'Back' }).click();
  await post(page, `/workflows/${workflow.id}/disable`, {});
});

test('#93: an all-tasks batch mixes local and tracker tasks and stops after N', async ({
  page,
}) => {
  const suffix = `a${Date.now().toString(36)}`;
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  const { project, workflow } = await fixtures(page, suffix);
  const label = `pick-${suffix}`;
  await post(page, '/tasks', { title: `Local pick ${suffix}`, labels: [label] });
  await page.reload();

  // Label a tracker task on the board, through the task drawer's Edit dialog.
  await page.getByText(`Batch issue 3 ${suffix}`).first().click();
  const drawer = page.getByRole('dialog', { name: `Batch issue 3 ${suffix}` });
  await drawer.getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit task' });
  await edit.getByLabel('Labels').fill(label);
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(drawer.getByRole('note')).toContainText('Edited here: labels');
  await page.keyboard.press('Escape');

  await tasksMenu(page, 'Run backlog');
  const dialog = page.getByRole('dialog', { name: 'Run backlog' });
  await expect(dialog.getByLabel('Task source', { exact: true })).toContainText('All tasks');
  await dialog.getByLabel('Label', { exact: true }).fill(label);
  await choose(dialog.getByLabel('Project', { exact: true }), { label: project.name });
  await choose(dialog.getByLabel('Workflow', { exact: true }), { label: workflow.name });
  await dialog.getByLabel('Stop after').fill('1');
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog).toContainText('stops after 1 task');
  const order = dialog.getByRole('list', { name: 'Start order' }).getByRole('listitem');
  await expect(order).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Back' }).click();
  await post(page, `/workflows/${workflow.id}/disable`, {});
});
