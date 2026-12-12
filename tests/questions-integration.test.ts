import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: uses the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
describe.skipIf(!enabled)('Answering an agent question (#42)', () => {
  let sql: any, service: any;
  let projectId: string;
  const question = {
    toolName: 'AskUserQuestion',
    input: {
      questions: [{ question: 'Open the PR?', options: [{ label: 'Yes' }, { label: 'No' }] }],
    },
  };
  const asked = async (request: object) => {
    const run = await service.enqueueRun({ projectId, prompt: 'Fixture', provider: 'claude' });
    const id = randomUUID();
    await service.ingest({
      id: randomUUID(),
      runId: run.id,
      sourceId: randomUUID(),
      sequence: 0,
      type: 'approval',
      data: { approvalId: id, ...request },
      at: new Date().toISOString(),
    });
    return { run, id };
  };
  const commands = (runId: string) =>
    sql`SELECT payload FROM commands WHERE run_id=${runId} AND type='approval'`;
  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'questions',${'/test/' + projectId})`;
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('sends the answers to the runner and records them', async () => {
    const { run, id } = await asked(question);
    await service.resolveApproval(id, 'allow', false, false, { 'Open the PR?': 'No' });
    expect(await commands(run.id)).toMatchObject([
      { payload: { approvalId: id, decision: 'allow', answers: { 'Open the PR?': 'No' } } },
    ]);
    const [event] =
      await sql`SELECT data FROM events WHERE type='approval_resolved' AND data->>'approvalId'=${id}`;
    expect(event.data.answers).toEqual({ 'Open the PR?': 'No' });
  });
  it('dismisses a question with deny and no answers', async () => {
    const { run, id } = await asked(question);
    await service.resolveApproval(id, 'deny');
    expect(await commands(run.id)).toEqual([{ payload: { approvalId: id, decision: 'deny' } }]);
  });
  it('refuses a bare approve, foreign answers, always and answers on other requests', async () => {
    const { run, id } = await asked(question);
    await expect(service.resolveApproval(id, 'allow')).rejects.toThrow('Answer the question');
    await expect(
      service.resolveApproval(id, 'allow', false, false, { 'Something else?': 'Yes' }),
    ).rejects.toThrow('does not match');
    await expect(
      service.resolveApproval(id, 'deny', false, false, { 'Open the PR?': 'No' }),
    ).rejects.toThrow('dismissed');
    const bash = await asked({ toolName: 'Bash', input: { command: 'pnpm test' } });
    await expect(
      service.resolveApproval(bash.id, 'allow', false, false, { x: 'y' }),
    ).rejects.toThrow('Only a question');
    expect(await commands(run.id)).toEqual([]);
    expect(await commands(bash.run.id)).toEqual([]);
  });
});
