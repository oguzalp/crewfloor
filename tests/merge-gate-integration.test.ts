import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like the other integration tests: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Merge gate on PostgreSQL (#49)', () => {
  let sql: any, workflows: any, service: any, approvals: any, merges: any;
  let projectId: string, sourceId: string, role: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const PR = 'https://github.com/acme/app/pull/12';

  /** Review → Merge on pass; a fail verdict ends the workflow. */
  const start = async () => {
    const [w] =
      await sql`INSERT INTO workflows(name,project_id,enabled) VALUES(${'Merge ' + randomUUID()},${projectId},true) RETURNING id`;
    const flow = [
      ['Review', 'role', role, { on_verdict: { pass: { step: 'Merge' }, fail: { end: true } } }],
      ['Merge', 'merge_gate', 'merge', { on_complete: { end: true } }],
    ] as const;
    for (const [i, [name, kind, target, transition]] of flow.entries())
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES(${w.id},${i},${name},${kind},${target},${kind === 'role' ? 'Review it' : ''},${sql.json(transition)})`;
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
  /** The review step ends with a pull request link and a verdict, past the 10 s guard. */
  const review = async (taskId: string, verdict = 'pass') => {
    const [run] =
      await sql`SELECT id FROM runs WHERE task_id=${taskId} ORDER BY created_at DESC LIMIT 1`;
    await event(run.id, 'status', { status: 'running' }, 1);
    await event(run.id, 'message', { text: `Opened ${PR}.\nVERDICT: ${verdict}` }, 2);
    await event(run.id, 'status', { status: 'completed', worktree: '/wt/merge' }, 3);
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${run.id}`;
    await workflows.workflowTick();
  };
  const mergeRun = async (taskId: string) =>
    (
      await sql`SELECT * FROM runs WHERE task_id=${taskId} AND input ? 'merge' ORDER BY created_at DESC LIMIT 1`
    )[0];
  const commandsOf = (runId: string) =>
    sql`SELECT * FROM commands WHERE run_id=${runId} AND type='merge-pr'`;
  const inbox = (runId: string) =>
    sql`SELECT * FROM approvals WHERE run_id=${runId} AND decision IS NULL`;
  const instance = async (id: string) =>
    (await sql`SELECT * FROM workflow_instances WHERE id=${id}`)[0];
  const setProject = (policy: string, method = 'squash') =>
    sql`UPDATE projects SET merge_policy=${policy}, merge_method=${method} WHERE id=${projectId}`;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    workflows = await import('../apps/api/src/workflows');
    service = await import('../apps/api/src/service');
    approvals = await import('../apps/api/src/workflow-approvals');
    merges = await import('../apps/api/src/workflow-merge');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'merge',${'/test/' + projectId})`;
    sourceId = (
      await sql`INSERT INTO task_sources(name,kind,config,next_sync_at) VALUES(${'Merge src ' + randomUUID()},'github',${sql.json({ owner: 'acme', repo: 'app', labels: ['crew'] })},'infinity') RETURNING id`
    )[0].id;
  });
  beforeEach(async () => {
    await sql`UPDATE workflows SET enabled=false`;
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
    await setProject('auto_after_review');
    role = 'Rev ' + randomUUID().slice(0, 6);
    await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs) VALUES(${'Rae ' + randomUUID().slice(0, 4)},${role},'claude',${sql.json(permissions)},8)`;
  });
  afterAll(async () => {
    // The 0020 and 0024 down files refuse to run over merge_gate steps.
    await sql`DELETE FROM workflow_instances WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
    await sql`DELETE FROM workflows WHERE project_id=${projectId}`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('defaults to auto_after_review and squash for existing and new projects', async () => {
    const [p] =
      await sql`INSERT INTO projects(name,path) VALUES('d',${'/test/' + randomUUID()}) RETURNING merge_policy, merge_method`;
    expect(p).toEqual({ merge_policy: 'auto_after_review', merge_method: 'squash' });
  });

  it('puts the project required checks into the merge command (none by default)', async () => {
    const [{ required_checks: none }] =
      await sql`SELECT required_checks FROM projects WHERE id=${projectId}`;
    expect(none).toEqual([]);
    await sql`UPDATE projects SET required_checks=${['sf-validate', 'tests']} WHERE id=${projectId}`;
    try {
      const { taskId } = await start();
      await review(taskId);
      const [command] = await commandsOf((await mergeRun(taskId)).id);
      expect(command.payload.requiredChecks).toEqual(['sf-validate', 'tests']);
    } finally {
      await sql`UPDATE projects SET required_checks='{}' WHERE id=${projectId}`;
    }
  });

  it('auto_after_review: a passing review hands the merge to the runner once, then ends the workflow', async () => {
    await setProject('auto_after_review', 'rebase');
    const { taskId, instanceId } = await start();
    await review(taskId);
    const run = await mergeRun(taskId);
    expect(run).toMatchObject({
      status: 'running',
      reason: null,
      prompt: 'Merge pull request #12',
    });
    const [command] = await commandsOf(run.id);
    expect(command.payload).toMatchObject({
      runId: run.id,
      owner: 'acme',
      repo: 'app',
      number: 12,
      method: 'rebase',
      worktree: '/wt/merge',
      trustHead: false,
    });
    expect(await inbox(run.id)).toHaveLength(0);
    // A second tick does not queue a second merge.
    await workflows.workflowTick();
    expect(await commandsOf(run.id)).toHaveLength(1);

    await event(run.id, 'artifact', { kind: 'merge', pr: PR, sha: 'abc123' }, 1);
    await event(run.id, 'status', { status: 'completed' }, 2);
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${run.id}`;
    await workflows.workflowTick();
    expect(await instance(instanceId)).toMatchObject({ status: 'done' });
    expect((await sql`SELECT status FROM tasks WHERE id=${taskId}`)[0].status).toBe('done');
  });

  const comments = (taskId: string) =>
    sql`SELECT c.payload FROM commands c JOIN runs r ON r.id = c.run_id
      WHERE r.task_id=${taskId} AND c.type='comment-pr'`;

  it('#276: posts the review once, with the credential of the merge, and not when switched off', async () => {
    const { taskId } = await start();
    await review(taskId);
    await workflows.workflowTick();
    const posted = await comments(taskId);
    expect(posted).toHaveLength(1);
    const merge = (await commandsOf((await mergeRun(taskId)).id))[0].payload;
    for (const key of ['host', 'owner', 'repo', 'number', 'connection', 'worktree', 'checkRemote'])
      expect(posted[0].payload[key]).toEqual(merge[key]);
    expect(posted[0].payload.body).toMatch(/^### Review: passed\n\n\*\*Rae .*Opened https:/s);

    await sql`UPDATE projects SET review_comments=false WHERE id=${projectId}`;
    try {
      const quiet = await start();
      await review(quiet.taskId, 'fail');
      expect(await comments(quiet.taskId)).toHaveLength(0);
    } finally {
      await sql`UPDATE projects SET review_comments=true WHERE id=${projectId}`;
    }
  });

  it('#276: a failed review is posted too; a connection for another server is a note, not a stop', async () => {
    const failed = await start();
    await review(failed.taskId, 'fail');
    expect((await comments(failed.taskId))[0].payload.body).toContain('### Review: needs work');

    const [local] = await sql`SELECT id FROM task_sources WHERE kind='local' LIMIT 1`;
    const [c] = await sql`INSERT INTO connections(name,kind,credential_ref,base_url)
      VALUES(${'GL ' + randomUUID()},'gitlab_token','GITLAB_TOKEN','https://git.acme.io') RETURNING id`;
    await sql`UPDATE projects SET code_host_connection_id=${c.id} WHERE id=${projectId}`;
    try {
      const { taskId, instanceId } = await start();
      await sql`UPDATE tasks SET source_id=${local.id} WHERE id=${taskId}`;
      const [run] = await sql`SELECT id FROM runs WHERE task_id=${taskId}`;
      await event(run.id, 'status', { status: 'running' }, 1);
      const text = 'See https://gitlab.com/acme/app/-/merge_requests/4\nVERDICT: fail';
      await event(run.id, 'message', { text }, 2);
      await event(run.id, 'status', { status: 'completed', worktree: '/wt/merge' }, 3);
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${run.id}`;
      await workflows.workflowTick();
      expect(await comments(taskId)).toHaveLength(0);
      const [note] = await sql`SELECT data FROM events
        WHERE run_id=${run.id} AND data->>'kind'='review_comment'`;
      expect(note.data.text).toContain('Could not post this result');
      expect(await instance(instanceId)).toMatchObject({ status: 'done' });
    } finally {
      await sql`UPDATE projects SET code_host_connection_id=NULL WHERE id=${projectId}`;
      await sql`DELETE FROM connections WHERE id=${c.id}`;
    }
  });

  it('#276: a workflow says before its start that the merge step has no token', async () => {
    const { mergeProblems } = await import('../apps/api/src/merge-ready');
    const report = {
      projects: [],
      errors: [],
      remotes: [
        {
          projectId,
          server: 'bitbucket.org',
          host: 'bitbucket',
          path: 'acme/app',
          hostToken: false,
        },
      ],
    };
    await sql`INSERT INTO settings(key,value) VALUES('projectFiles',${sql.json(report)})
      ON CONFLICT (key) DO UPDATE SET value=excluded.value`;
    try {
      const problem = await mergeProblems();
      const merge = { targetKind: 'merge_gate' };
      expect(problem({ projectId, steps: [merge] })).toContain('no Bitbucket token');
      expect(problem({ projectId, steps: [merge] })).toContain('merges the pull request');
      const open = { targetKind: 'open_pr' };
      expect(problem({ projectId, steps: [open, merge] })).toContain('opens the pull request');
      expect(problem({ projectId, steps: [] })).toBeNull();
      expect(problem({ projectId: randomUUID(), steps: [merge] })).toBeNull();
    } finally {
      await sql`DELETE FROM settings WHERE key='projectFiles'`;
    }
  });

  it('human: the merge waits for an approval and goes to the runner on allow only', async () => {
    await setProject('human');
    const { taskId } = await start();
    await review(taskId);
    const run = await mergeRun(taskId);
    expect(run).toMatchObject({ status: 'queued', reason: 'confirm' });
    expect(await commandsOf(run.id)).toHaveLength(0);
    const [ask] = await inbox(run.id);
    expect(ask.request).toMatchObject({
      kind: 'workflow',
      action: 'start_step',
      title: 'Merge PR #12?',
    });

    await approvals.resolveWorkflowApproval(ask.id, 'allow');
    expect((await mergeRun(taskId)).status).toBe('running');
    const commands = await commandsOf(run.id);
    expect(commands).toHaveLength(1);
    expect(commands[0].payload.trustHead).toBe(true);
    // Answering twice does not merge twice.
    await approvals.resolveWorkflowApproval(ask.id, 'allow');
    expect(await commandsOf(run.id)).toHaveLength(1);
  });

  it('human: deny cancels the merge and the workflow', async () => {
    await setProject('human');
    const { taskId, instanceId } = await start();
    await review(taskId);
    const run = await mergeRun(taskId);
    await approvals.resolveWorkflowApproval((await inbox(run.id))[0].id, 'deny');
    expect(await commandsOf(run.id)).toHaveLength(0);
    expect((await mergeRun(taskId)).status).toBe('cancelled');
    expect(await instance(instanceId)).toMatchObject({ status: 'cancelled' });
  });

  it('a refused merge (head moved) waits for a person; allow retries with the current head', async () => {
    const { taskId, instanceId } = await start();
    await review(taskId);
    const first = await mergeRun(taskId);
    await event(
      first.id,
      'status',
      {
        status: 'failed',
        error: 'The pull request head abc1234 is not the reviewed commit def5678',
      },
      1,
    );
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${first.id}`;
    await workflows.workflowTick();
    expect(await instance(instanceId)).toMatchObject({ status: 'waiting', reason: 'step_failed' });
    const [ask] = await inbox(first.id);
    expect(ask.request.title).toBe('Merge failed');

    await approvals.resolveWorkflowApproval(ask.id, 'allow');
    const second = await mergeRun(taskId);
    expect(second.id).not.toBe(first.id);
    expect((await commandsOf(second.id))[0].payload.trustHead).toBe(true);
  });

  describe('waiting for running checks (#66)', () => {
    const pendingError = 'checks_pending: sf-validate';
    const fail = async (runId: string, error: string) => {
      await event(runId, 'status', { status: 'failed', error }, 1);
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
      await workflows.workflowTick();
    };
    const due = (instanceId: string) =>
      sql`UPDATE workflow_instances SET retry_at=now() - interval '1 second' WHERE id=${instanceId}`;

    it('asks the runner to wait, then retries a minute later without the inbox and merges', async () => {
      const { taskId, instanceId } = await start();
      await review(taskId);
      const first = await mergeRun(taskId);
      expect((await commandsOf(first.id))[0].payload).toMatchObject({
        waitForChecks: true,
        trustHead: false,
      });
      await fail(first.id, pendingError);
      const waiting = await instance(instanceId);
      expect(waiting).toMatchObject({
        status: 'waiting',
        reason: 'checks',
        error: 'Waiting for checks: sf-validate',
      });
      expect(waiting.retry_at.getTime()).toBeGreaterThan(Date.now() + 30000);
      expect(waiting.checks_deadline.getTime()).toBeGreaterThan(Date.now() + 59 * 60000);
      expect(await inbox(first.id)).toHaveLength(0);
      // Not before the retry is due.
      await workflows.workflowTick();
      expect((await mergeRun(taskId)).id).toBe(first.id);

      await due(instanceId);
      await workflows.workflowTick();
      const second = await mergeRun(taskId);
      expect(second.id).not.toBe(first.id);
      expect(second).toMatchObject({ status: 'running', reason: null });
      expect((await commandsOf(second.id))[0].payload).toMatchObject({
        trustHead: false,
        waitForChecks: true,
      });
      // A second pending answer keeps the first deadline.
      await fail(second.id, pendingError);
      expect((await instance(instanceId)).checks_deadline).toEqual(waiting.checks_deadline);

      await due(instanceId);
      await workflows.workflowTick();
      const third = await mergeRun(taskId);
      await event(third.id, 'artifact', { kind: 'merge', pr: PR, sha: 'abc123' }, 1);
      await event(third.id, 'status', { status: 'completed' }, 2);
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${third.id}`;
      await workflows.workflowTick();
      expect(await instance(instanceId)).toMatchObject({ status: 'done' });
      expect((await sql`SELECT status FROM tasks WHERE id=${taskId}`)[0].status).toBe('done');
    });

    it('stops for a person once the deadline passed, naming the checks', async () => {
      const { taskId, instanceId } = await start();
      await review(taskId);
      const first = await mergeRun(taskId);
      await fail(first.id, pendingError);
      await sql`UPDATE workflow_instances SET checks_deadline=now() - interval '1 second' WHERE id=${instanceId}`;
      await due(instanceId);
      await workflows.workflowTick();
      const second = await mergeRun(taskId);
      await fail(second.id, pendingError);
      expect(await instance(instanceId)).toMatchObject({
        status: 'waiting',
        reason: 'step_failed',
        error: 'Checks still running after 60 min: sf-validate',
        checks_deadline: null,
      });
      expect(await inbox(second.id)).toHaveLength(1);
      expect((await sql`SELECT status FROM tasks WHERE id=${taskId}`)[0].status).toBe('blocked');
    });

    it('a timeout of 0 refuses at once, as before', async () => {
      await sql`UPDATE projects SET checks_timeout_minutes=0 WHERE id=${projectId}`;
      try {
        const { taskId } = await start();
        await review(taskId);
        const run = await mergeRun(taskId);
        expect((await commandsOf(run.id))[0].payload.waitForChecks).toBe(false);
      } finally {
        await sql`UPDATE projects SET checks_timeout_minutes=60 WHERE id=${projectId}`;
      }
    });

    it('a red check does not wait', async () => {
      const { taskId, instanceId } = await start();
      await review(taskId);
      const run = await mergeRun(taskId);
      await fail(run.id, 'Required checks are not green: sf-validate');
      expect(await instance(instanceId)).toMatchObject({
        status: 'waiting',
        reason: 'step_failed',
      });
      expect(await inbox(run.id)).toHaveLength(1);
    });
  });

  it('a failing review never reaches the merge step', async () => {
    const { taskId, instanceId } = await start();
    await review(taskId, 'fail');
    expect(await mergeRun(taskId)).toBeUndefined();
    expect(await instance(instanceId)).toMatchObject({ status: 'done' });
  });

  describe('tasks from other sources (#69)', () => {
    const fromSource = async (kind: string) => {
      const [other] =
        await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${kind + ' ' + randomUUID()},${kind},'infinity') RETURNING id`;
      const saved = sourceId;
      sourceId = other.id;
      try {
        return await start();
      } finally {
        sourceId = saved;
      }
    };

    it('merges the pull request the previous step linked, checked against origin, with the host token', async () => {
      const { taskId } = await fromSource('fake');
      await review(taskId);
      const run = await mergeRun(taskId);
      expect(run).toMatchObject({ status: 'running', prompt: 'Merge pull request #12' });
      const [command] = await commandsOf(run.id);
      expect(command.payload).toMatchObject({
        host: 'github',
        owner: 'acme',
        repo: 'app',
        number: 12,
        checkRemote: true,
        connection: { name: 'Host GITHUB_TOKEN', credentialRef: 'GITHUB_TOKEN' },
      });
    });

    /** A step of a non-GitHub task prints `text` and passes; returns the merge run, if any. */
    const printed = async (text: string) => {
      const { taskId, instanceId } = await fromSource('fake');
      const [run] =
        await sql`SELECT id FROM runs WHERE task_id=${taskId} ORDER BY created_at DESC LIMIT 1`;
      await event(run.id, 'status', { status: 'running' }, 1);
      await event(run.id, 'message', { text: `${text}\nVERDICT: pass` }, 2);
      await event(run.id, 'status', { status: 'completed', worktree: '/wt/merge' }, 3);
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${run.id}`;
      await workflows.workflowTick();
      return { merge: await mergeRun(taskId), instanceId };
    };
    const gitlabConnection = async (baseUrl: string | null) => {
      const [c] = await sql`INSERT INTO connections(name,kind,credential_ref,base_url)
        VALUES(${'GitLab ' + randomUUID()},'gitlab_token','GITLAB_TOKEN',${baseUrl}) RETURNING id, name`;
      return c;
    };
    const useConnection = (id: string | null) =>
      sql`UPDATE projects SET code_host_connection_id=${id} WHERE id=${projectId}`;

    it('#74/#75: a gitlab.com merge request merges with the host GITLAB_TOKEN when the project names none', async () => {
      const { merge } = await printed(
        'Opened https://gitlab.com/acme/platform/app/-/merge_requests/34',
      );
      expect(merge.prompt).toBe('Merge pull request #34');
      expect((await commandsOf(merge.id))[0].payload).toMatchObject({
        host: 'gitlab',
        baseUrl: 'https://gitlab.com',
        owner: 'acme/platform',
        repo: 'app',
        number: 34,
        checkRemote: true,
        connection: { name: 'Host GITLAB_TOKEN', credentialRef: 'GITLAB_TOKEN' },
      });
    });

    it('#76: a Bitbucket pull request merges with the host BITBUCKET_TOKEN or the project connection', async () => {
      const link = 'Opened https://bitbucket.org/acme/app/pull-requests/8';
      const { merge } = await printed(link);
      expect((await commandsOf(merge.id))[0].payload).toMatchObject({
        host: 'bitbucket',
        owner: 'acme',
        repo: 'app',
        number: 8,
        connection: { name: 'Host BITBUCKET_TOKEN', credentialRef: 'BITBUCKET_TOKEN' },
      });
      // #77: an OAuth sign-in keeps its source, so the runner refreshes it instead of using it as a key.
      const [c] =
        await sql`INSERT INTO connections(name,kind,credential_source,sealed_secret,key_id,oauth_grant)
        VALUES(${'BB ' + randomUUID()},'bitbucket_token','oauth','x','0123456789abcdef',${randomUUID()})
        RETURNING id, name`;
      await useConnection(c.id);
      try {
        const again = await printed(link);
        expect((await commandsOf(again.merge.id))[0].payload.connection).toMatchObject({
          name: c.name,
          credentialSource: 'oauth',
          keyId: '0123456789abcdef',
        });
      } finally {
        await useConnection(null);
        await sql`DELETE FROM connections WHERE id=${c.id}`;
      }
    });

    it("#8: a project's GitHub App connection reaches the runner with its kind and App ID", async () => {
      const [app] = await sql`INSERT INTO connections(name,kind,credential_ref,app_id)
        VALUES(${'App ' + randomUUID()},'github_app','ACME_APP_KEY','42') RETURNING id, name`;
      await useConnection(app.id);
      try {
        const { merge } = await printed(`Opened ${PR}.`);
        expect((await commandsOf(merge.id))[0].payload.connection).toMatchObject({
          name: app.name,
          credentialRef: 'ACME_APP_KEY',
          kind: 'github_app',
          appId: '42',
        });
      } finally {
        await useConnection(null);
        await sql`DELETE FROM connections WHERE id=${app.id}`;
      }
    });

    it("#75: a self-managed merge request merges with the project's GitLab connection", async () => {
      const c = await gitlabConnection('https://git.acme.io/');
      await useConnection(c.id);
      try {
        const { merge } = await printed('Opened https://git.acme.io/acme/app/-/merge_requests/5.');
        expect((await commandsOf(merge.id))[0].payload).toMatchObject({
          host: 'gitlab',
          baseUrl: 'https://git.acme.io',
          number: 5,
          connection: {
            name: c.name,
            credentialRef: 'GITLAB_TOKEN',
            baseUrl: 'https://git.acme.io',
          },
        });
      } finally {
        await useConnection(null);
        await sql`DELETE FROM connections WHERE id=${c.id}`;
      }
    });

    it('#75: a merge request on a server no connection names is not a merge target', async () => {
      const { merge, instanceId } = await printed(
        'Opened https://evil.example/acme/app/-/merge_requests/5',
      );
      expect(merge).toBeUndefined();
      expect((await instance(instanceId)).error).toMatch(/No pull request link was found/);
    });

    it("#75: a project's GitHub connection replaces the host GITHUB_TOKEN; a GitLab one stays out of GitHub merges", async () => {
      const [gh] = await sql`INSERT INTO connections(name,kind,credential_ref)
        VALUES(${'GH ' + randomUUID()},'github_token','ACME_GH') RETURNING id, name`;
      await useConnection(gh.id);
      try {
        const { merge } = await printed(`Opened ${PR}.`);
        expect((await commandsOf(merge.id))[0].payload.connection).toMatchObject({
          name: gh.name,
          credentialRef: 'ACME_GH',
        });
        const c = await gitlabConnection(null);
        await useConnection(c.id);
        const again = await printed(`Opened ${PR}.`);
        expect((await commandsOf(again.merge.id))[0].payload.connection.name).toBe(
          'Host GITHUB_TOKEN',
        );
        await useConnection(null);
        await sql`DELETE FROM connections WHERE id=${c.id}`;
      } finally {
        await useConnection(null);
        await sql`DELETE FROM connections WHERE id=${gh.id}`;
      }
    });

    it('#75: a GitLab connection for another server refuses before queuing a merge', async () => {
      const c = await gitlabConnection('https://git.acme.io');
      const other = await gitlabConnection('https://git.other.io');
      await useConnection(other.id);
      try {
        const { merge, instanceId } = await printed(
          'Opened https://git.acme.io/acme/app/-/merge_requests/5',
        );
        expect(merge).toBeUndefined();
        expect((await instance(instanceId)).error).toMatch(
          /is on https:\/\/git.acme.io, but the project's GitLab connection .* is for https:\/\/git.other.io/,
        );
      } finally {
        await useConnection(null);
        await sql`DELETE FROM connections WHERE id IN (${c.id}, ${other.id})`;
      }
    });

    it('a retry after a refusal keeps the same pull request and the origin check', async () => {
      const { taskId, instanceId } = await fromSource('fake');
      await review(taskId);
      const first = await mergeRun(taskId);
      await event(first.id, 'status', { status: 'failed', error: 'GitHub said no' }, 1);
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${first.id}`;
      await workflows.workflowTick();
      expect(await instance(instanceId)).toMatchObject({
        status: 'waiting',
        reason: 'step_failed',
      });
      await approvals.resolveWorkflowApproval((await inbox(first.id))[0].id, 'allow');
      const second = await mergeRun(taskId);
      expect(second.id).not.toBe(first.id);
      expect((await commandsOf(second.id))[0].payload).toMatchObject({
        owner: 'acme',
        repo: 'app',
        number: 12,
        checkRemote: true,
        trustHead: true,
      });
    });

    it('a GitHub source task keeps its repository and connection rule', async () => {
      const { taskId } = await start();
      await review(taskId);
      const [command] = await commandsOf((await mergeRun(taskId)).id);
      expect(command.payload.checkRemote).toBe(false);
    });

    it('takes the link from an earlier step when the review names the pull request only by number', async () => {
      const [other] =
        await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'fake ' + randomUUID()},'fake','infinity') RETURNING id`;
      const [w] =
        await sql`INSERT INTO workflows(name,project_id,enabled) VALUES(${'Dev merge ' + randomUUID()},${projectId},true) RETURNING id`;
      const flow = [
        ['Develop', 'role', role, { on_complete: { step: 'Review' } }],
        ['Review', 'role', role, { on_verdict: { pass: { step: 'Merge' }, fail: { end: true } } }],
        ['Merge', 'merge_gate', 'merge', { on_complete: { end: true } }],
      ] as const;
      for (const [i, [name, kind, target, transition]] of flow.entries())
        await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES(${w.id},${i},${name},${kind},${target},${kind === 'role' ? 'Do it' : ''},${sql.json(transition)})`;
      const [t] =
        await sql`INSERT INTO tasks(title,description,source_id) VALUES('Fix login','500',${other.id}) RETURNING id`;
      await workflows.startInstance(w.id, t.id);
      const step = async (text: string) => {
        const [run] =
          await sql`SELECT id FROM runs WHERE task_id=${t.id} ORDER BY created_at DESC LIMIT 1`;
        await event(run.id, 'status', { status: 'running' }, 1);
        await event(run.id, 'message', { text }, 2);
        await event(run.id, 'status', { status: 'completed', worktree: '/wt/merge' }, 3);
        await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${run.id}`;
        await workflows.workflowTick();
      };
      await step(`Opened ${PR}.`);
      await step('PR #12 passes QA.\nVERDICT: pass');
      const [command] = await commandsOf((await mergeRun(t.id)).id);
      expect(command.payload).toMatchObject({
        owner: 'acme',
        repo: 'app',
        number: 12,
        checkRemote: true,
      });
    });

    it('refuses a review that printed no pull request link', async () => {
      const { taskId, instanceId } = await fromSource('fake');
      const [run] =
        await sql`SELECT id FROM runs WHERE task_id=${taskId} ORDER BY created_at DESC LIMIT 1`;
      await event(run.id, 'status', { status: 'running' }, 1);
      await event(run.id, 'message', { text: 'Looks good.\nVERDICT: pass' }, 2);
      await event(run.id, 'status', { status: 'completed', worktree: '/wt/merge' }, 3);
      await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${run.id}`;
      await workflows.workflowTick();
      expect(await instance(instanceId)).toMatchObject({
        status: 'escalated',
        reason: 'step_failed',
      });
      expect((await instance(instanceId)).error).toMatch(/No pull request link/);
    });
  });

  describe('revert checks (#174)', () => {
    const merged = async (extra: { checkedAt?: string; createdAt?: string } = {}) => {
      const merge = {
        owner: 'acme',
        repo: 'app',
        number: 12,
        method: 'squash',
        connection: { name: 'gh', credentialRef: 'GH_TOKEN' },
        worktree: null,
      };
      const [r] =
        await sql`INSERT INTO runs(project_id,provider,prompt,input,status,revert_checked_at,created_at)
        VALUES(${projectId},'claude','Merge pull request #12',${sql.json({ merge })},'completed',
          ${extra.checkedAt ?? null},${extra.createdAt ?? new Date().toISOString()}) RETURNING id`;
      return r.id as string;
    };
    const pending = () =>
      sql`SELECT payload FROM commands WHERE type='check-reverts' AND status='pending'`;
    const online = (lastSeen: string) =>
      sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen })})
        ON CONFLICT(key) DO UPDATE SET value=excluded.value`;
    beforeEach(async () => {
      await sql`DELETE FROM commands WHERE type='check-reverts'`;
      // Merge runs of other cases are not this case's business.
      await sql`UPDATE runs SET revert_checked_at=now() WHERE input ? 'merge'`;
      await online(new Date().toISOString());
    });

    it('queues one command for due merge runs, unchecked first, and none while one is pending', async () => {
      const day = 86400000;
      const recent = await merged({ checkedAt: new Date(Date.now() - 2 * 3600000).toISOString() });
      const fresh = await merged();
      await merged({ checkedAt: new Date(Date.now() - 60000).toISOString() }); // checked a minute ago
      await merged({
        checkedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
        createdAt: new Date(Date.now() - 31 * day).toISOString(),
      }); // past the 30-day window
      expect(await merges.revertCheckTick()).toBe(true);
      const [command] = await pending();
      expect(command.payload.merges.map((m: { runId: string }) => m.runId)).toEqual([
        fresh,
        recent,
      ]);
      expect(command.payload.merges[0]).toEqual({
        runId: fresh,
        host: 'github',
        baseUrl: null,
        owner: 'acme',
        repo: 'app',
        number: 12,
        connection: { name: 'gh', credentialRef: 'GH_TOKEN' },
      });
      await merges.revertCheckTick();
      expect(await pending()).toHaveLength(1);
    });

    it('queues nothing when nothing is due or the runner is offline', async () => {
      expect(await merges.revertCheckTick()).toBe(true);
      expect(await pending()).toHaveLength(0);
      await merged();
      await online(new Date(Date.now() - 60000).toISOString());
      expect(await merges.revertCheckTick()).toBe(false);
      expect(await pending()).toHaveLength(0);
    });

    it('stores reports idempotently, never overwrites a revert and rejects bad bodies', async () => {
      const id = await merged();
      const other = await merged();
      const url = 'https://github.com/acme/app/pull/13';
      const report = {
        checked: [
          { runId: id, revertedBy: url },
          { runId: other, revertedBy: null },
        ],
      };
      await merges.applyRevertReport(report);
      await merges.applyRevertReport(report);
      await merges.applyRevertReport({ checked: [{ runId: id, revertedBy: null }] });
      const rows =
        await sql`SELECT id, reverted_by, revert_checked_at FROM runs WHERE id IN (${id}, ${other})`;
      const byId = Object.fromEntries(rows.map((r: any) => [r.id, r]));
      expect(byId[id].reverted_by).toBe(url);
      expect(byId[other].reverted_by).toBeNull();
      expect(byId[other].revert_checked_at).not.toBeNull();
      await expect(
        merges.applyRevertReport({
          checked: [{ runId: id, revertedBy: 'https://evil.example/x' }],
        }),
      ).rejects.toThrow();
      await expect(merges.applyRevertReport({ checked: [{ runId: 'x' }] })).rejects.toThrow();
    });
  });

  it('removes the revert columns with the 0032 down file', async () => {
    const migrations = await import('../apps/api/src/migrate');
    const columns = () =>
      sql`SELECT column_name FROM information_schema.columns WHERE table_name='runs' AND column_name IN ('reverted_by','revert_checked_at')`;
    // Rolling back past 0033 drops users; tokens other test files left behind would then fail its FK on the way up.
    await sql`DELETE FROM api_tokens`;
    await migrations.rollback(31);
    expect(await columns()).toHaveLength(0);
    await migrations.migrate();
    expect(await columns()).toHaveLength(2);
  });

  it('restores the previous schema with the 0024 down file', async () => {
    await sql`DELETE FROM workflow_instances WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
    await sql`DELETE FROM workflows WHERE project_id=${projectId}`;
    const migrations = await import('../apps/api/src/migrate');
    await migrations.rollback(23);
    const gone =
      await sql`SELECT column_name FROM information_schema.columns WHERE table_name='projects' AND column_name LIKE 'merge_%'`;
    expect(gone).toHaveLength(0);
    await migrations.migrate();
    const [back] = await sql`SELECT merge_policy FROM projects WHERE id=${projectId}`;
    expect(back.merge_policy).toBe('auto_after_review');
  });
});
