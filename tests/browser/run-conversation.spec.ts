import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');

// #221: a run reads as one conversation; a long one can be read from its start.
test('shows a run as a conversation with readable tool lines and an approval', async ({ page }) => {
  test.setTimeout(90000);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const suffix = Date.now().toString(36);
  const [project, first, run, approval] = Array.from({ length: 4 }, () => randomUUID());
  const session = 'session-' + suffix;
  const add = (runId: string, sequence: number, type: string, data: object) =>
    sql`INSERT INTO events(id,run_id,source_id,sequence,type,data)
      VALUES(${randomUUID()},${runId},${'c' + runId},${sequence},${type},${sql.json(data)})`;
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${project},${'Chat ' + suffix},${'/e2e/c' + suffix})`;
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,session_id,reply,created_at)
      VALUES(${first},${project},'claude','First request','completed','{}',${session},'First answer',now() - interval '1 hour')`;
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,session_id)
      VALUES(${run},${project},'claude',${'Fix the login ' + suffix},'waiting_approval','{}',${session})`;
    await add(run, 1, 'message', { text: 'The very first words.', delta: true });
    await sql`INSERT INTO events(id,run_id,source_id,sequence,type,data)
      SELECT gen_random_uuid(), ${run}, ${'c' + run}, n, 'message',
        jsonb_build_object('text', ' word' || n, 'delta', true)
      FROM generate_series(2, 1100) n ORDER BY n`;
    const command = { command: 'pnpm test login' };
    await add(run, 1101, 'tool', {
      phase: 'started',
      id: 'r',
      name: 'Read',
      input: { file_path: '/x/login.ts' },
    });
    await add(run, 1102, 'tool', { phase: 'completed', id: 'r', result: 'export {}' });
    await add(run, 1103, 'tool', { phase: 'started', id: 'b', name: 'Bash', input: command });
    await add(run, 1104, 'tool', {
      phase: 'completed',
      id: 'b',
      result: '1 test failed',
      isError: true,
    });
    await sql`INSERT INTO approvals(id,run_id,request)
      VALUES(${approval},${run},${sql.json({ toolName: 'Bash', input: { command: 'git push' }, title: 'Push it' })})`;

    await signIn(page);
    await page.goto(`/runs/${run}`);
    const chat = page.getByRole('region', { name: 'Conversation' });
    await expect(chat).toContainText('First request');
    await expect(chat).toContainText('First answer');
    // The failed command shows its output without a click, and nothing shows as JSON.
    await expect(
      chat.getByRole('button', { name: /^Read 1 file and ran 1 command/ }),
    ).toBeVisible();
    await expect(chat).toContainText('1 test failed');
    await expect(chat).not.toContainText('"phase"');
    await chat.getByRole('button', { name: /Read \/x\/login\.ts/ }).click();
    await expect(chat).toContainText('export {}');

    await expect(chat).not.toContainText('The very first words.');
    await chat.getByRole('button', { name: 'Load the earlier part' }).click();
    await expect(chat).toContainText('The very first words.');

    // Decided here, it also leaves the Approvals panel's list.
    await expect(chat.getByText('Push it', { exact: true })).toBeVisible();
    await chat.getByRole('button', { name: 'Reject' }).click();
    await expect(chat.getByRole('button', { name: 'Reject' })).toHaveCount(0);
    const [row] = await sql`SELECT decision FROM approvals WHERE id=${approval}`;
    expect(row.decision).toBe('deny');
  } finally {
    await sql`DELETE FROM approvals WHERE run_id=${run}`;
    await sql`DELETE FROM events WHERE run_id=${run}`;
    await sql`DELETE FROM runs WHERE project_id=${project}`;
    await sql`DELETE FROM projects WHERE id=${project}`;
    await sql.end();
  }
});
