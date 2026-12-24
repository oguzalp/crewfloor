import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mcpTestsEnabled, startApiProcess } from './fixtures/mcp-api';
import { signIn } from '../scripts/sign-in.mjs';

/** The real API process (#7); this test plays the runner. */
describe.skipIf(!mcpTestsEnabled)('project cloned from a Git address', () => {
  let api: Awaited<ReturnType<typeof startApiProcess>>;
  let sql: any;
  let session: Record<string, string>;
  const suffix = Date.now().toString(36);
  const made: string[] = [];
  const connections: string[] = [];

  const admin = (path: string, body?: object, method = body ? 'POST' : 'GET') =>
    fetch(`${api.base}/api/v1${path}`, {
      method,
      headers: {
        ...session,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
  const runner = (endpoint: string, body: unknown) =>
    fetch(`${api.base}/api/v1/runner/${endpoint}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${api.runnerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const clone = async (body: object) => {
    const res = await admin('/projects/clone', body);
    const project = await res.json();
    if (res.status === 201) made.push(project.id);
    return { status: res.status, project };
  };
  const commands = (projectId: string) =>
    sql`SELECT id, payload FROM commands WHERE type='project.clone'
      AND payload->>'projectId'=${projectId} ORDER BY created_at`;
  const answer = async (projectId: string, error: string | null) =>
    runner(`projects/${projectId}/folder`, {
      commandId: (await commands(projectId)).at(-1).id,
      error,
    });
  const folder = async (id: string) =>
    (await sql`SELECT folder_status, folder_error FROM projects WHERE id=${id}`)[0];
  const connect = async (kind: string, name: string) => {
    const [row] = await sql`INSERT INTO connections(name, kind, credential_ref)
      VALUES (${`${name} ${suffix}`}, ${kind}, 'CLONE_FIXTURE_TOKEN') RETURNING id`;
    connections.push(row.id);
    return row.id as string;
  };

  beforeAll(async () => {
    api = await startApiProcess();
    sql = api.sql;
    session = await signIn(api.base, { appToken: api.appToken });
    await runner('heartbeat', {
      protocolVersion: 1,
      providers: {},
      activeRunIds: [],
      projectRoots: ['/srv/work'],
    });
  });
  afterAll(async () => {
    if (made.length) {
      await sql`UPDATE runs SET status='completed' WHERE project_id IN ${sql(made)}`;
      await sql`UPDATE projects SET folder_status='ready', code_host_connection_id=NULL WHERE id IN ${sql(made)}`;
    }
    if (connections.length) await sql`DELETE FROM connections WHERE id IN ${sql(connections)}`;
    await api.stop();
  });

  it('queues the clone, refuses runs until it is there and starts no CEO', async () => {
    const { status, project } = await clone({
      url: `https://someone@github.com/acme/app-${suffix}.git`,
      branch: 'next',
    });
    expect(status).toBe(201);
    expect(project).toMatchObject({
      name: `app-${suffix}`,
      path: `/srv/work/app-${suffix}`,
      cloneUrl: `https://github.com/acme/app-${suffix}.git`,
      folderStatus: 'creating',
      runInPlace: false,
      fetchBase: true,
    });
    const [command] = await commands(project.id);
    expect(command.payload).toMatchObject({
      url: project.cloneUrl,
      branch: 'next',
      path: project.path,
      connection: null,
    });
    const launch = () =>
      admin('/runs', { projectId: project.id, provider: 'claude', prompt: 'clone fixture' });
    expect((await launch()).status).toBe(409);
    await sql`INSERT INTO goals(title, project_id) VALUES ('Clone goal', ${project.id})`;
    expect((await answer(project.id, null)).status).toBe(200);
    expect((await folder(project.id)).folder_status).toBe('ready');
    const [ceo] = await sql`SELECT
      (SELECT count(*)::int FROM runs WHERE project_id=${project.id}) +
      (SELECT count(*)::int FROM ceo_plans WHERE project_id=${project.id}) AS n`;
    expect(ceo.n).toBe(0);
    expect((await launch()).status).toBe(201);
  });

  it('keeps the failure and retries with the connection the project has now', async () => {
    const first = await connect('github_token', 'First');
    const { project } = await clone({
      url: `git@github.com:acme/retry-${suffix}.git`,
      codeHostConnectionId: first,
    });
    expect((await commands(project.id))[0].payload.connection).toMatchObject({
      kind: 'github_token',
      credentialRef: 'CLONE_FIXTURE_TOKEN',
    });
    await answer(project.id, 'The repository was not found');
    expect(await folder(project.id)).toEqual({
      folder_status: 'failed',
      folder_error: 'The repository was not found',
    });
    const second = await connect('github_token', 'Second');
    await admin(`/projects/${project.id}`, { codeHostConnectionId: second }, 'PATCH');
    expect((await admin(`/projects/${project.id}/create-folder`, {})).status).toBe(202);
    const sent = await commands(project.id);
    expect(sent).toHaveLength(2);
    expect(sent[1].payload.connection.name).toBe(`Second ${suffix}`);
    expect((await admin(`/projects/${project.id}`, undefined, 'DELETE')).status).toBe(200);
  });

  it('refuses bad addresses and a connection for another server, and stores nothing', async () => {
    const gitlab = await connect('gitlab_token', 'Lab');
    const linear = await connect('linear_key', 'Linear');
    const url = `https://github.com/acme/refused-${suffix}`;
    for (const body of [
      { url: 'file:///etc' },
      { url: 'ext::sh -c id' },
      { url: `https://me:tok-sentinel@github.com/acme/refused-${suffix}` },
      { url, branch: '--upload-pack=x' },
      { url, codeHostConnectionId: gitlab },
      { url, codeHostConnectionId: linear },
    ]) {
      const { status, project } = await clone(body);
      expect(status, JSON.stringify(body)).toBe(400);
      expect(JSON.stringify(project)).not.toContain('tok-sentinel');
    }
    expect(
      await sql`SELECT id FROM projects WHERE clone_url LIKE ${`%refused-${suffix}%`}`,
    ).toHaveLength(0);
  });
});
