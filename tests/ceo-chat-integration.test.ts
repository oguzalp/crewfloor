import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PLAN_REPLACED } from '../packages/shared/src';

const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('the CEO in a chat, on PostgreSQL', () => {
  let sql: any, chats: any, plans: any, routes: any, items: any;
  let projectId: string, ceoId: string, workerId: string;
  const tag = randomUUID().slice(0, 6);
  const role = `Analyst ${tag}`;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const agent = async (name: string, agentRole: string) =>
    (
      await sql`INSERT INTO agents(name,role,runtime,permissions) VALUES(${name},${agentRole},'claude',${sql.json(permissions)}) RETURNING id`
    )[0].id as string;
  const chat = async (prompt: string, agentId = ceoId) =>
    chats.startConversation({ agentId, projectId, prompt }, randomUUID());
  /** The run ended with a session, so the next message continues it. */
  const finish = (id: string) =>
    sql`UPDATE runs SET status='completed', session_id='s', worktree='/w', reply='ok' WHERE id=${id}`;
  const platformRun = async (id: string) => {
    const [r] = await sql`SELECT * FROM runs WHERE id=${id}`;
    return {
      ...r,
      agentId: r.agent_id,
      projectId: r.project_id,
      conversationId: r.conversation_id,
    };
  };
  const propose = async (runId: string, agentOrRole: string, title = `Report ${randomUUID()}`) =>
    plans.proposePlan(await platformRun(runId), { tasks: [{ title, agentOrRole }] });

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    chats = await import('../apps/api/src/conversations');
    plans = await import('../apps/api/src/ceo-plans');
    routes = await import('../apps/api/src/conversation-routes');
    items = await import('../apps/api/src/notification-items');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},${'Invest ' + tag},${'/test/' + projectId})`;
    ceoId = await agent(`Chief ${tag}`, 'ceo');
    workerId = await agent(`Linus ${tag}`, role);
  });
  afterAll(async () => {
    // Another suite's CEO must stay the first one.
    await sql`UPDATE agents SET archived_at=now() WHERE id IN ${sql([ceoId, workerId])}`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('knows the office, while the chat keeps only what the user typed', async () => {
    const { conversation, run } = await chat('Which shares?');
    expect(run.prompt).toBe('Which shares?');
    expect(run.input.ceoMessage).toBe('Which shares?');
    expect(run.input.ceoContext).toContain(`id ${workerId}`);
    expect(run.input.ceoContext).toContain(`This chat's project: Invest ${tag} id ${projectId}`);

    await finish(run.id);
    const same = await chats.sendMessage(conversation.id, { prompt: 'And then?' }, randomUUID());
    expect(same.input.ceoContext).toBeUndefined();
    await finish(same.id);
    const later = await agent(`Later ${tag}`, role);
    const changed = await chats.sendMessage(conversation.id, { prompt: 'Now?' }, randomUUID());
    expect(changed.input.ceoContext).toContain(`id ${later}`);
    await sql`UPDATE agents SET archived_at=now() WHERE id=${later}`;
  });

  it('gives another agent no office context', async () => {
    const { run } = await chat('Hello', workerId);
    expect(run.input).not.toHaveProperty('ceoContext');
    expect(run.input).not.toHaveProperty('ceoMessage');
  });

  it('finds a role whatever its case, and an agent by its name', async () => {
    const a = await chat('By role');
    const byRole = await propose(a.run.id, role.toUpperCase());
    const plan = await plans.confirmPlan(byRole.planId, {});
    expect(plan.created[0].runId).toBeTruthy();
    const b = await chat('By name');
    const byName = await propose(b.run.id, `linus ${tag}`);
    const [row] = await sql`SELECT tasks, reason FROM ceo_plans WHERE id=${byName.planId}`;
    expect(row.tasks[0].agentOrRole).toBe(workerId);
    const c = await chat('Nobody');
    const nobody = await propose(c.run.id, `Nobody ${tag}`);
    await expect(plans.confirmPlan(nobody.planId, {})).rejects.toThrow(/No active agent/);
    // The card stays open, so the user can choose an agent on it.
    const chosen = await plans.confirmPlan(nobody.planId, {
      tasks: [{ title: 'Chosen', agentOrRole: workerId }],
    });
    expect(chosen.status).toBe('confirmed');
  });

  it('a new plan replaces the one waiting in the same chat, and only that one', async () => {
    const other = await chat('Other chat');
    const elsewhere = await propose(other.run.id, role);
    const { conversation, run } = await chat('First');
    const first = await propose(run.id, role);
    expect(first.note).toContain('under your reply in this chat');
    await finish(run.id);
    const next = await chats.sendMessage(conversation.id, { prompt: 'Second' }, randomUUID());
    const second = await propose(next.id, role);

    const thread = await routes.conversationWithTurns(conversation.id);
    const byId = Object.fromEntries(thread.plans.map((p: any) => [p.id, p]));
    expect(byId[first.planId]).toMatchObject({ status: 'dismissed', reason: PLAN_REPLACED });
    expect(byId[second.planId]).toMatchObject({ status: 'proposed', runId: next.id });
    const waiting = (await plans.waitingPlans()).map((p: any) => p.id);
    expect(waiting).toContain(second.planId);
    expect(waiting).toContain(elsewhere.planId);
    expect(waiting).not.toContain(first.planId);
  });

  it('tells about a waiting plan until it is answered, and not about its run', async () => {
    const { conversation, run } = await chat('Tell me');
    const { planId } = await propose(run.id, role);
    await finish(run.id);
    const heard = async () =>
      items.notificationItems(sql, ['needs_you', 'run_done'], new Date(Date.now() - 60_000));
    const before = await heard();
    expect(before.find((x: any) => x.id === planId)).toMatchObject({
      title: `Chief ${tag} has a plan ready for you`,
      path: `/chat/${conversation.id}?approvals=1`,
    });
    expect(before.some((x: any) => x.id === run.id)).toBe(false);
    await plans.dismissPlan(planId);
    expect((await heard()).some((x: any) => x.id === planId)).toBe(false);
  });
});
