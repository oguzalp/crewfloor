import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { choose } from './select';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');

// #276: a merge step without a token is named before the start; review comments have a switch.
test('warns that the merge step has no token and switches review comments', async ({ page }) => {
  // The dev server compiles three pages on the first visit.
  test.setTimeout(90000);
  const suffix = Date.now().toString(36);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const [project, workflow, task] = Array.from({ length: 3 }, () => randomUUID());
  const name = `Merge ready ${suffix}`;
  const warning = /no GitLab token for this project/;
  const remote = {
    projectId: project,
    server: 'gitlab.com',
    host: 'gitlab',
    path: 'acme/app',
    hostToken: false,
  };
  const [before] = await sql`SELECT value FROM settings WHERE key='projectFiles'`;
  const shot = (file: string) =>
    process.env.SHOT_DIR && page.screenshot({ path: `${process.env.SHOT_DIR}/${file}.png` });
  await signIn(page);
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${project},${name},${'/e2e/m' + suffix})`;
    await sql`INSERT INTO workflows(id,name,project_id,enabled) VALUES(${workflow},${name},${project},true)`;
    await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES
      (${workflow},0,'Review','role','QA','Check',${sql.json({ on_complete: { step: 'Merge' } })}),
      (${workflow},1,'Merge','merge_gate','merge','',${sql.json({ on_complete: { end: true } })})`;
    await sql`INSERT INTO tasks(id,title) VALUES(${task},${'Ready ' + suffix})`;
    const report = { projects: [], errors: [], remotes: [remote] };
    await sql`INSERT INTO settings(key,value) VALUES('projectFiles',${sql.json(report)})
      ON CONFLICT (key) DO UPDATE SET value=excluded.value`;

    await page.goto('/workflows');
    const card = page.getByRole('article', { name: `Workflow ${name}` });
    await expect(card.getByRole('note')).toContainText(warning);
    await shot('merge-problem-card');
    await page.goto(`/workflows/${workflow}`);
    await expect(page.getByRole('note')).toContainText(warning);

    await page.goto('/tasks');
    await page.getByText(`Ready ${suffix}`).first().click();
    const start = page.getByRole('region', { name: 'Workflow', exact: true });
    await choose(start.getByRole('combobox'), { label: name });
    await expect(start.getByRole('note')).toContainText(warning);
    await shot('merge-problem-start');

    await page.getByRole('note').getByRole('link', { name: 'Project settings' }).click();
    await page.getByRole('button', { name: new RegExp(`(Settings|Edit).*${name}`) }).click();
    const dialog = page.getByRole('dialog', { name });
    const box = dialog.getByLabel(`Post review results for ${name}`);
    await expect(box).toBeChecked();
    await box.scrollIntoViewIfNeeded();
    await shot('review-comments-setting');
    await box.click();
    await expect(box).not.toBeChecked();
    const [row] = await sql`SELECT review_comments FROM projects WHERE id=${project}`;
    expect(row.review_comments).toBe(false);
  } finally {
    if (before)
      await sql`UPDATE settings SET value=${sql.json(before.value)} WHERE key='projectFiles'`;
    else await sql`DELETE FROM settings WHERE key='projectFiles'`;
    await sql`DELETE FROM tasks WHERE id=${task}`;
    await sql`DELETE FROM workflows WHERE id=${workflow}`;
    await sql`DELETE FROM projects WHERE id=${project}`;
    await sql.end();
  }
});
