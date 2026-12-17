import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  deniedReport,
  finishPrompt,
  UNATTENDED_NOTE,
  VERDICT_LINE,
} from '../packages/shared/src/index';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Workflow advance on PostgreSQL (#46c)', () => {
  let sql: any, workflows: any, service: any;
  let projectId: string, sourceId: string, role: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const verdictStep = { on_verdict: { pass: { step: 'Review' }, fail: { back: 'Develop' } } };
  const steps = (qa: object = verdictStep, approvalBefore = false) => [
    ['Develop', { on_complete: { step: 'QA' } }, approvalBefore],
    ['QA', qa, false],
    ['Review', { on_complete: { end: true } }, false],
  ];
  /** Inserts an enabled, API-only workflow and starts it on a new task. */
  const start = async (
    opts: {
      loopLimit?: number;
      maxDepth?: number;
      flow?: any[];
      unattended?: boolean;
      review?: 'deny' | 'auto';
    } = {},
  ) => {
    const [w] =
      await sql`INSERT INTO workflows(name,project_id,enabled,loop_limit,max_depth,unattended,permission_review) VALUES(${'Adv ' + randomUUID()},${projectId},true,${opts.loopLimit ?? 3},${opts.maxDepth ?? 8},${opts.unattended ?? false},${opts.review ?? 'deny'}) RETURNING id`;
    for (const [i, [name, transition, approvalBefore]] of (opts.flow ?? steps()).entries())
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition,approval_before) VALUES(${w.id},${i},${name},'role',${role},${'Do ' + name + ' for {{task.title}}. Before: {{handoff}}'},${sql.json(transition)},${approvalBefore})`;
    const [t] =
      await sql`INSERT INTO tasks(title,description,source_id) VALUES('Fix login','500',${sourceId}) RETURNING id`;
    const inst = await workflows.startInstance(w.id, t.id);
    return { taskId: t.id as string, instanceId: inst.id as string };
  };
  const event = (runId: string, type: string, data: object, sequence: number) =>
    service.ingest({
      id: randomUUID(),
      runId,
      sourceId: `test:${runId}`,
      sequence,
      type,
      data,
      at: new Date().toISOString(),
    });
  /** Ends a run through ingest() as the runner would, then ages it past the 10 s guard. */
  const finish = async (
    runId: string,
    status: string,
    {
      text = 'Done.',
      worktree = '/wt/flow',
      age = true,
      reason = undefined as string | undefined,
    } = {},
  ) => {
    await event(runId, 'status', { status: 'running' }, 1);
    await event(runId, 'message', { text }, 2);
    await event(runId, 'status', { status, worktree, ...(reason ? { reason } : {}) }, 3);
    if (age) await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
  };
  const instance = async (id: string) =>
    (await sql`SELECT * FROM workflow_instances WHERE id=${id}`)[0];
  const runsOf = (taskId: string) =>
    sql`SELECT r.*, s.name AS step FROM runs r LEFT JOIN workflow_steps s ON s.id::text = r.input->>'stepId'
      WHERE r.task_id=${taskId} ORDER BY r.created_at`;
  const lastRun = async (taskId: string) => (await runsOf(taskId)).at(-1);
  const inbox = (runId: string) =>
    sql`SELECT * FROM approvals WHERE run_id=${runId} AND decision IS NULL`;
  const taskStatus = async (id: string) =>
    (await sql`SELECT status FROM tasks WHERE id=${id}`)[0]?.status;
  /** Runs Develop → QA once and has QA answer the verdict. */
  const loop = async (taskId: string, verdict: string) => {
    await finish((await lastRun(taskId)).id, 'completed');
    await workflows.workflowTick();
    await finish((await lastRun(taskId)).id, 'completed', {
      text: `Checked.\nVERDICT: ${verdict}`,
    });
    await workflows.workflowTick();
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    workflows = await import('../apps/api/src/workflows');
    service = await import('../apps/api/src/service');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'advance',${'/test/' + projectId})`;
    sourceId = (
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Adv src ' + randomUUID()},'fake','infinity') RETURNING id`
    )[0].id;
  });
  beforeEach(async () => {
    await sql`UPDATE workflows SET enabled=false WHERE trigger IS NOT NULL`;
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
    role = 'Dev ' + randomUUID().slice(0, 6);
    for (const name of ['Ada', 'Quinn']) {
      const n = `${name} ${randomUUID().slice(0, 4)}`;
      await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs) VALUES(${n},${role},'claude',${sql.json(permissions)},8)`;
    }
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('runs Develop → QA → Review in the first worktree and ends with the task done', async () => {
    const { taskId, instanceId } = await start();
    const develop = await lastRun(taskId);
    await finish(develop.id, 'completed', { text: 'Patched the handler.', age: false });
    await workflows.workflowTick();
    // The runner may still hold the folder lock: no next step within 10 s of the run's end.
    expect(await runsOf(taskId)).toHaveLength(1);
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${develop.id}`;
    await workflows.workflowTick();
    const qa = await lastRun(taskId);
    expect(qa).toMatchObject({ step: 'QA', status: 'queued' });
    expect(qa.input.worktree).toBe('/wt/flow');
    expect(qa.prompt).toContain('Before: Patched the handler.');
    expect(qa.prompt).toMatch(/VERDICT: pass/);

    await finish(qa.id, 'completed', { text: 'Looks right.\n\n**VERDICT: pass**', worktree: '/x' });
    await workflows.workflowTick();
    const review = await lastRun(taskId);
    expect(review).toMatchObject({ step: 'Review' });
    expect(review.input.worktree).toBe('/wt/flow');
    await finish(review.id, 'completed');
    await workflows.workflowTick();

    expect(await instance(instanceId)).toMatchObject({
      status: 'done',
      depth: 2,
      worktree: '/wt/flow',
    });
    expect(await taskStatus(taskId)).toBe('done');
    // The verdict advance() used is kept on the run (#59); steps without one stay NULL.
    expect((await runsOf(taskId)).map((r: any) => r.verdict)).toEqual([null, 'pass', null]);
    const handoffs =
      await sql`SELECT reason, to_step_id FROM handoffs WHERE instance_id=${instanceId} ORDER BY created_at`;
    expect(handoffs.map((h: any) => h.reason)).toEqual(['start', 'next', 'next', 'end']);
    expect(handoffs[3].to_step_id).toBeNull();
    const [push] =
      await sql`SELECT payload FROM task_outbox WHERE task_id=${taskId} AND op='status' AND done_at IS NULL`;
    expect(push.payload).toEqual({ status: 'done' });
    const events =
      await sql`SELECT data FROM events WHERE type='handoff' AND data->>'instanceId'=${instanceId} ORDER BY at`;
    expect(events.at(-1).data).toMatchObject({ fromStep: 'QA', toStep: 'Review' });
  });

  it('escalates the 4th QA return, then "Try again" runs Developer and "Stop" cancels', async () => {
    const { taskId, instanceId } = await start({ loopLimit: 3 });
    for (let i = 0; i < 3; i++) await loop(taskId, 'fail');
    expect(await instance(instanceId)).toMatchObject({ status: 'running', loops: { Develop: 3 } });
    expect((await lastRun(taskId)).step).toBe('Develop');
    await loop(taskId, 'fail');
    const qa = await lastRun(taskId);
    expect(qa).toMatchObject({ step: 'QA', status: 'completed' });
    expect(await instance(instanceId)).toMatchObject({ status: 'escalated', reason: 'loop_limit' });
    expect(qa.verdict).toBe('fail'); // stored on an escalating step too (#59)
    expect(await taskStatus(taskId)).toBe('blocked');
    await workflows.workflowTick();
    const [item] = await inbox(qa.id);
    expect(await inbox(qa.id)).toHaveLength(1);
    expect(item.request).toMatchObject({
      kind: 'workflow',
      action: 'escalated',
      instanceId,
      stepName: 'Develop',
      taskTitle: 'Fix login',
      reason: 'loop_limit',
    });
    await expect(service.resolveApproval(item.id, 'allow', true)).rejects.toThrow(/for good/);

    await service.resolveApproval(item.id, 'allow');
    await service.resolveApproval(item.id, 'allow'); // a repeated answer is a no-op
    const again = await lastRun(taskId);
    expect(again).toMatchObject({ step: 'Develop', status: 'queued' });
    expect(again.input.worktree).toBe('/wt/flow');
    expect(await instance(instanceId)).toMatchObject({ status: 'running', loops: { Develop: 4 } });
    const [resolved] = await sql`SELECT data FROM events WHERE source_id=${'approval:' + item.id}`;
    expect(resolved.data).toMatchObject({ kind: 'workflow', decision: 'allow' });

    // The loop counter is not reset: the next return escalates again.
    await loop(taskId, 'fail');
    const [stop] = await inbox((await lastRun(taskId)).id);
    await service.resolveApproval(stop.id, 'deny');
    expect(await instance(instanceId)).toMatchObject({ status: 'cancelled' });
    expect(await taskStatus(taskId)).toBe('blocked');
    await expect(service.resolveApproval(item.id, 'deny')).rejects.toThrow(/already resolved/);
  });

  it('escalates to a human on an escalate target and "Try again" re-runs the same step (#78)', async () => {
    const flow = [
      ['Develop', { on_verdict: { pass: { step: 'QA' }, fail: { escalate: true } } }, false],
      ['QA', { on_complete: { end: true } }, false],
    ];
    const { taskId, instanceId } = await start({ flow });
    const dev = await lastRun(taskId);
    await finish(dev.id, 'completed', { text: 'Nothing left to build.\nVERDICT: fail' });
    await workflows.workflowTick();
    expect(await runsOf(taskId)).toHaveLength(1); // QA never starts
    expect(await instance(instanceId)).toMatchObject({
      status: 'escalated',
      reason: 'agent_declined',
      depth: 0,
    });
    expect(await taskStatus(taskId)).toBe('blocked'); // never 'done' as `end` would set
    const [item] = await inbox(dev.id);
    expect(item.request).toMatchObject({
      action: 'escalated',
      stepName: 'Develop',
      reason: 'agent_declined',
      title: 'Develop handed the task back to you',
    });
    await service.resolveApproval(item.id, 'allow');
    expect(await lastRun(taskId)).toMatchObject({ step: 'Develop', status: 'queued' });
    expect(await instance(instanceId)).toMatchObject({ status: 'running' });
  });

  it('escalates the 5th hand-off with max depth 4', async () => {
    const { taskId, instanceId } = await start({ loopLimit: 10, maxDepth: 4 });
    await loop(taskId, 'fail');
    await loop(taskId, 'fail');
    expect(await instance(instanceId)).toMatchObject({ status: 'running', depth: 4 });
    await finish((await lastRun(taskId)).id, 'completed');
    await workflows.workflowTick();
    expect(await instance(instanceId)).toMatchObject({
      status: 'escalated',
      reason: 'max_depth',
      depth: 5,
    });
    expect((await lastRun(taskId)).step).toBe('Develop');
  });

  it('waits on an interrupted step with one inbox item and never replays it', async () => {
    const { taskId, instanceId } = await start();
    const develop = await lastRun(taskId);
    await finish(develop.id, 'interrupted');
    await workflows.workflowTick();
    await workflows.workflowTick();
    expect(await runsOf(taskId)).toHaveLength(1);
    expect(await instance(instanceId)).toMatchObject({ status: 'waiting', reason: 'interrupted' });
    const items = await inbox(develop.id);
    expect(items).toHaveLength(1);
    expect(items[0].request).toMatchObject({ action: 'interrupted', stepName: 'Develop' });
  });

  it('waits on a failed step, escalates a missing verdict and cancels with a stopped run', async () => {
    const failed = await start();
    await finish((await lastRun(failed.taskId)).id, 'failed');
    const noVerdict = await start();
    await finish((await lastRun(noVerdict.taskId)).id, 'completed');
    const stopped = await start();
    const stoppedRun = await lastRun(stopped.taskId);
    await workflows.workflowTick();
    await finish((await lastRun(noVerdict.taskId)).id, 'completed', { text: 'Fine I think.' });
    await finish(stoppedRun.id, 'cancelled');
    await workflows.workflowTick();
    expect(await instance(failed.instanceId)).toMatchObject({
      status: 'waiting',
      reason: 'step_failed',
    });
    expect(await instance(noVerdict.instanceId)).toMatchObject({
      status: 'escalated',
      reason: 'step_failed',
      error: expect.stringMatching(/VERDICT/),
    });
    expect((await lastRun(noVerdict.taskId)).step).toBe('QA');
    expect(await instance(stopped.instanceId)).toMatchObject({ status: 'cancelled' });
    expect(await inbox(stoppedRun.id)).toHaveLength(0);
  });

  it('asks a step without its verdict to finish in the same session twice, then escalates', async () => {
    const { taskId, instanceId } = await start({ unattended: true });
    await finish((await lastRun(taskId)).id, 'completed');
    await workflows.workflowTick();
    const qa = await lastRun(taskId);
    await sql`UPDATE runs SET session_id='sess-qa' WHERE id=${qa.id}`;
    // The agent asked instead of answering: no VERDICT line.
    await finish(qa.id, 'completed', { text: 'Should I also check the logout flow?' });
    await workflows.workflowTick();
    const nudge = await lastRun(taskId);
    expect(nudge).toMatchObject({ step: 'QA', status: 'queued', agent_id: qa.agent_id });
    expect(nudge.prompt).toBe(finishPrompt(VERDICT_LINE));
    expect(nudge.input).toMatchObject({
      sessionId: 'sess-qa',
      worktree: '/wt/flow',
      nudge: 1,
      unattended: true,
    });
    expect(qa.prompt).toContain(UNATTENDED_NOTE);
    expect(nudge.input.platformTokenHash).toBeUndefined();
    expect(await instance(instanceId)).toMatchObject({
      status: 'running',
      current_run_id: nudge.id,
    });
    const [handoff] = await sql`SELECT * FROM handoffs WHERE from_run_id=${qa.id}`;
    expect(handoff).toMatchObject({ reason: 'nudge', to_run_id: nudge.id });
    await sql`UPDATE runs SET session_id='sess-qa' WHERE id=${nudge.id}`;
    await finish(nudge.id, 'completed', { text: 'Still unsure.' });
    await workflows.workflowTick();
    const second = await lastRun(taskId);
    expect(second.input.nudge).toBe(2);
    await sql`UPDATE runs SET session_id='sess-qa' WHERE id=${second.id}`;
    await finish(second.id, 'completed', { text: 'Still unsure.' });
    await workflows.workflowTick();
    expect(await runsOf(taskId)).toHaveLength(4);
    expect(await instance(instanceId)).toMatchObject({
      status: 'escalated',
      error: expect.stringMatching(/VERDICT/),
    });
  });

  it('does not nudge a workflow that is not unattended: the step stops for a person', async () => {
    const { taskId, instanceId } = await start();
    expect((await lastRun(taskId)).input.unattended).toBeUndefined();
    await finish((await lastRun(taskId)).id, 'completed');
    await workflows.workflowTick();
    const qa = await lastRun(taskId);
    await sql`UPDATE runs SET session_id='sess-qa3' WHERE id=${qa.id}`;
    await finish(qa.id, 'completed', { text: 'Which browser?' });
    await workflows.workflowTick();
    expect(await runsOf(taskId)).toHaveLength(2);
    expect(await instance(instanceId)).toMatchObject({ status: 'escalated' });
  });

  it('moves on after a nudge that gives the verdict', async () => {
    const { taskId } = await start({ unattended: true });
    await finish((await lastRun(taskId)).id, 'completed');
    await workflows.workflowTick();
    const qa = await lastRun(taskId);
    await sql`UPDATE runs SET session_id='sess-qa2' WHERE id=${qa.id}`;
    await finish(qa.id, 'completed', { text: 'Which browser?' });
    await workflows.workflowTick();
    await finish((await lastRun(taskId)).id, 'completed', {
      text: 'Assumptions: Chrome.\nVERDICT: pass',
    });
    await workflows.workflowTick();
    expect((await lastRun(taskId)).step).toBe('Review');
  });

  it('a Continue of the run a step stopped on rejoins the workflow and moves it on', async () => {
    const { taskId, instanceId } = await start();
    await finish((await lastRun(taskId)).id, 'completed');
    await workflows.workflowTick();
    const qa = await lastRun(taskId);
    // No session: no nudge, the step escalates for a human.
    await finish(qa.id, 'completed', { text: 'Which browser should I test?' });
    await workflows.workflowTick();
    expect(await instance(instanceId)).toMatchObject({ status: 'escalated' });
    expect(await inbox(qa.id)).toHaveLength(1);
    const flow = await workflows.workflowToContinue(qa.id);
    expect(flow).toMatchObject({ instanceId, reportLine: VERDICT_LINE, unattended: false });
    // What POST /runs/:id/continue queues: the same session, carrying the step.
    const [next] = await sql`INSERT INTO runs(project_id,task_id,provider,prompt,input,agent_id)
      VALUES(${projectId},${taskId},'claude','Chrome only',${sql.json({ ...qa.input, workflowInstanceId: instanceId, stepId: flow.stepId })},${qa.agent_id}) RETURNING id`;
    expect(await workflows.continueInWorkflow(qa.id, next.id, flow)).toBe(true);
    expect(await inbox(qa.id)).toHaveLength(0);
    expect(await instance(instanceId)).toMatchObject({
      status: 'running',
      current_run_id: next.id,
    });
    // Only once: the workflow has moved on to the continuation.
    expect(await workflows.workflowToContinue(qa.id)).toBeNull();
    expect(await workflows.continueInWorkflow(qa.id, next.id, flow)).toBe(false);
    await finish(next.id, 'completed', { text: 'Tested in Chrome.\nVERDICT: pass' });
    await workflows.workflowTick();
    expect((await lastRun(taskId)).step).toBe('Review');
  });

  it('asks before an approval_before step; deny cancels the instance and keeps the task', async () => {
    const flow = steps(verdictStep, true);
    const denied = await start({ flow });
    const run = await lastRun(denied.taskId);
    expect(run).toMatchObject({ status: 'queued', reason: 'confirm' });
    const [ask] = await inbox(run.id);
    expect(ask.request).toMatchObject({ action: 'start_step', title: 'Start Develop?' });
    await service.resolveApproval(ask.id, 'deny');
    expect((await lastRun(denied.taskId)).status).toBe('cancelled');
    expect(await instance(denied.instanceId)).toMatchObject({ status: 'cancelled' });
    expect(await taskStatus(denied.taskId)).toBeDefined();

    const allowed = await start({ flow });
    const [allow] = await inbox((await lastRun(allowed.taskId)).id);
    await service.resolveApproval(allow.id, 'allow');
    expect(await lastRun(allowed.taskId)).toMatchObject({ status: 'queued', reason: null });

    // Cancelling a workflow's confirm run from the board keeps its task too.
    const cancelled = await start({ flow });
    await service.cancelRun((await lastRun(cancelled.taskId)).id);
    expect(await taskStatus(cancelled.taskId)).toBeDefined();
  });

  it('escalates on the previous run when the next step cannot start, and tries it again', async () => {
    const { taskId, instanceId } = await start();
    const [qaAgent] = await sql`SELECT id FROM agents WHERE role=${role} LIMIT 1`;
    await sql`UPDATE workflow_steps SET target_kind='agent', target=${qaAgent.id}
      WHERE name='QA' AND workflow_id=(SELECT workflow_id FROM workflow_instances WHERE id=${instanceId})`;
    await sql`UPDATE agents SET archived_at=now() WHERE id=${qaAgent.id}`;
    const develop = await lastRun(taskId);
    await finish(develop.id, 'completed');
    await workflows.workflowTick();
    const inst = await instance(instanceId);
    expect(inst).toMatchObject({ status: 'escalated', reason: 'step_failed', depth: 1 });
    expect(inst.error).toMatch(/archived/);
    const [item] = await inbox(develop.id);
    expect(item.request).toMatchObject({ action: 'step_failed', stepName: 'QA' });
    // Still archived: the answer is refused and the item stays open.
    await expect(service.resolveApproval(item.id, 'allow')).rejects.toThrow(/archived/);
    expect(await inbox(develop.id)).toHaveLength(1);
    await sql`UPDATE agents SET archived_at=NULL WHERE id=${qaAgent.id}`;
    await service.resolveApproval(item.id, 'allow');
    expect(await lastRun(taskId)).toMatchObject({ step: 'QA', agent_id: qaAgent.id });
  });

  it('advances a finished step once under parallel ticks', async () => {
    const { taskId, instanceId } = await start();
    const develop = await lastRun(taskId);
    await finish(develop.id, 'completed');
    await Promise.all([
      workflows.workflowTick(),
      workflows.workflowTick(),
      workflows.workflowTick(),
    ]);
    expect(await runsOf(taskId)).toHaveLength(2);
    const from =
      await sql`SELECT 1 FROM handoffs WHERE instance_id=${instanceId} AND from_run_id=${develop.id}`;
    expect(from).toHaveLength(1);
  });

  describe('step reports (#106)', () => {
    const statusStep = {
      on_outcome: { success: { step: 'Review' }, failed: { back: 'Develop' } },
    };
    const report = (runId: string, body: object) =>
      event(runId, 'message', { kind: 'report', text: 'r', report: body }, 4);
    /** Develop done; QA (a status step) has run and is about to be finished. */
    const toQa = async (qa: object = statusStep, unattended = false) => {
      const started = await start({ flow: steps(qa), unattended });
      await finish((await lastRun(started.taskId)).id, 'completed');
      await workflows.workflowTick();
      return { ...started, qa: await lastRun(started.taskId) };
    };

    it('asks a Claude status step for structured output and routes by its report', async () => {
      const { taskId, qa } = await toQa();
      expect(qa.input.stepReport).toBe(true);
      expect(qa.prompt).toContain('call the `handoff` tool once with `status`');
      await finish(qa.id, 'completed', { text: 'Checked it.', age: false });
      await report(qa.id, {
        status: 'success',
        summary: 'Works on staging',
        warnings: ['Coverage dropped'],
        assumptions: ['Used UTC'],
      });
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${qa.id}`;
      await workflows.workflowTick();
      const [stored] = await sql`SELECT outcome, verdict, report FROM runs WHERE id=${qa.id}`;
      expect(stored).toMatchObject({ outcome: 'success', verdict: 'pass' });
      expect(stored.report).toMatchObject({
        source: 'structured',
        summary: 'Works on staging',
        warnings: ['Coverage dropped'],
        assumptions: ['Used UTC'],
        questions: [],
      });
      const review = await lastRun(taskId);
      expect(review).toMatchObject({ step: 'Review', status: 'queued', reason: null });
      expect(review.prompt).toContain('Works on staging');
      expect(review.prompt).toContain('Warnings:\n- Coverage dropped');
      expect(review.prompt).toContain('Reply:\nChecked it.');
    });

    it('reads the handoff status first, then a status line with its lists', async () => {
      const first = await toQa();
      await finish(first.qa.id, 'completed', { text: 'STATUS: success', age: false });
      await sql`INSERT INTO events(id,run_id,source_id,sequence,type,data,at)
        VALUES(${randomUUID()},${first.qa.id},${'platform:handoff:' + first.qa.id},0,'message',
          ${sql.json({ kind: 'handoff', text: 'Found two bugs', status: 'failed', warnings: ['x'] })},now())`;
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${first.qa.id}`;
      await workflows.workflowTick();
      expect(await lastRun(first.taskId)).toMatchObject({ step: 'Develop' });
      expect((await sql`SELECT report FROM runs WHERE id=${first.qa.id}`)[0].report).toMatchObject({
        status: 'failed',
        source: 'handoff',
        warnings: ['x'],
      });

      const second = await toQa();
      await finish(second.qa.id, 'completed', {
        text: 'Done.\n\nAssumptions:\n- Kept v1 API\n\nStatus: approved',
      });
      await workflows.workflowTick();
      expect(await lastRun(second.taskId)).toMatchObject({ step: 'Review' });
      expect((await sql`SELECT report FROM runs WHERE id=${second.qa.id}`)[0].report).toMatchObject(
        {
          status: 'success',
          source: 'text',
          assumptions: ['Kept v1 API'],
        },
      );
    });

    it('escalates a blocked report with its questions on the card', async () => {
      const { instanceId, taskId, qa } = await toQa();
      await finish(qa.id, 'completed', { age: false });
      await report(qa.id, {
        status: 'blocked',
        summary: 'The staging database is gone',
        questions: ['Which database should I use?'],
      });
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${qa.id}`;
      await workflows.workflowTick();
      const inst = await instance(instanceId);
      expect(inst).toMatchObject({ status: 'escalated', reason: 'agent_blocked' });
      expect(inst.error).toContain('Which database should I use?');
      const [item] = await inbox(qa.id);
      expect(item.request).toMatchObject({
        action: 'escalated',
        reason: 'agent_blocked',
        title: 'QA is blocked and needs you',
      });
      expect(await taskStatus(taskId)).toBe('blocked');
    });

    it('waits for a person before the next step when the report has a reviewed list', async () => {
      const { taskId, qa } = await toQa({ ...statusStep, review_if: ['warnings'] });
      await finish(qa.id, 'completed', { age: false });
      await report(qa.id, { status: 'success', summary: 'ok', warnings: ['Flaky test'] });
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${qa.id}`;
      await workflows.workflowTick();
      const review = await lastRun(taskId);
      expect(review).toMatchObject({ step: 'Review', status: 'queued', reason: 'confirm' });
      const [item] = await inbox(review.id);
      expect(item.request).toMatchObject({
        action: 'start_step',
        title: 'Review 1 warnings before Review',
      });
      await service.resolveApproval(item.id, 'allow');
      expect((await lastRun(taskId)).reason).toBeNull();
    });

    it('passes auto review only to an unattended workflow that chose it (#111)', async () => {
      const auto = await start({ unattended: true, review: 'auto' });
      expect((await lastRun(auto.taskId)).input).toMatchObject({
        unattended: true,
        autoReview: true,
      });
      const attended = await start({ review: 'auto' });
      const input = (await lastRun(attended.taskId)).input;
      expect(input.unattended).toBeUndefined();
      expect(input.autoReview).toBeUndefined();
    });

    it('escalates a plain step the runner stopped after refused actions (#109)', async () => {
      const { instanceId, taskId } = await start({ unattended: true });
      const dev = await lastRun(taskId);
      expect(dev.input).toMatchObject({ unattended: true, maxDenials: 5 });
      expect(dev.input.autoReview).toBeUndefined();
      await finish(dev.id, 'completed', { age: false });
      await report(dev.id, deniedReport(['Bash: git push origin main', 'WebFetch']));
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${dev.id}`;
      await workflows.workflowTick();
      const inst = await instance(instanceId);
      expect(inst).toMatchObject({ status: 'escalated', reason: 'agent_blocked' });
      expect(inst.error).toContain('Allow Bash: git push origin main?');
      expect(await taskStatus(taskId)).toBe('blocked');
    });

    it('nudges an unattended status step that ended without a status', async () => {
      const { taskId, qa } = await toQa(statusStep, true);
      await sql`UPDATE runs SET session_id='s-1' WHERE id=${qa.id}`;
      await finish(qa.id, 'completed', { text: 'Should I use Postgres or SQLite?' });
      await workflows.workflowTick();
      const nudge = await lastRun(taskId);
      expect(nudge).toMatchObject({ step: 'QA', status: 'queued' });
      expect(nudge.input).toMatchObject({ sessionId: 's-1', nudge: 1, stepReport: true });
      expect(nudge.prompt).toContain('without its status');
      expect(nudge.prompt).toContain('`STATUS: success`');
    });
  });
});
