import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dropExtensionSchemas } from '../scripts/extension-schemas.mjs';
// Integration tests are opt-in and require an isolated database ending in _test.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  // Read when the API is imported below.
  Object.assign(process.env, {
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    APP_TOKEN: randomBytes(24).toString('hex'),
    RUNNER_TOKEN: randomBytes(24).toString('hex'),
    PORT: String(45000 + Math.floor(Math.random() * 2000)),
    API_BIND: '127.0.0.1',
  });
}
// What a distribution writes in this file; no other file of the API changes for an extension.
vi.mock('../apps/api/src/extension-registry', async () => ({
  apiExtensions: [(await import('./fixtures/example-extension/api')).exampleExtension],
}));

type Who = 'admin' | 'member' | 'viewer';

describe.skipIf(!enabled)('an example extension (#17)', () => {
  let sql: typeof import('../apps/api/src/db').sql;
  let migrations: typeof import('../apps/api/src/migrate');
  let folder: string;
  let service: typeof import('../apps/api/src/service');
  const base = `http://127.0.0.1:${process.env.PORT}/api/v1/extensions`;
  const projectId = randomUUID();
  const cookies = {} as Record<Who, string>;
  const users: string[] = [];

  beforeAll(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'crewfloor-extension-'));
    ({ sql } = await import('../apps/api/src/db'));
    migrations = await import('../apps/api/src/migrate');
    await sql.unsafe(dropExtensionSchemas);
    await migrations.migrate();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'ext',${'/test/' + projectId})`;
    service = await import('../apps/api/src/service');
    const auth = await import('../apps/api/src/auth');
    const [workspace] = await sql`SELECT id FROM workspaces LIMIT 1`;
    for (const role of ['admin', 'member', 'viewer'] as const) {
      const [user] = await sql`INSERT INTO users(username,password_hash)
        VALUES(${`ext-${role}-${projectId.slice(0, 8)}`},'x') RETURNING id`;
      users.push(user.id);
      await sql`INSERT INTO memberships(workspace_id,user_id,role)
        VALUES(${workspace.id},${user.id},${role})`;
      const token = await auth.createSession(user.id, { headers: {} } as never);
      cookies[role] = `${auth.SESSION_COOKIE}=${token}`;
    }
    // The real API in this process, so its registry is the one mocked above.
    await import('../apps/api/src/index');
    await vi.waitFor(async () => expect((await fetch(base)).status).toBe(401));
  });
  afterAll(async () => {
    // Older migrations' round trips in other files would stop at the extension's foreign key.
    await sql.unsafe(dropExtensionSchemas);
    await sql`DELETE FROM audit_log WHERE user_id IN ${sql(users)}`;
    await sql`DELETE FROM users WHERE id IN ${sql(users)}`;
    await sql`DELETE FROM projects WHERE id=${projectId}`;
    await rm(folder, { recursive: true, force: true });
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  const call = (who: Who | null, url: string, body?: object, method = body ? 'PUT' : 'GET') =>
    fetch(base + url, {
      method,
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        ...(who && { cookie: cookies[who] }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
  const note = `/example-notes/notes/${projectId}`;
  const schemas = async () =>
    (await sql`SELECT nspname FROM pg_namespace WHERE nspname LIKE 'ext\\_%'`).map(
      (x) => x.nspname,
    );

  it('serves its route on its own table, with the sign-in and role checks of core', async () => {
    expect((await call(null, note)).status).toBe(401);
    expect((await call('viewer', note)).status).toBe(404);
    for (const who of ['viewer', 'member'] as const)
      expect((await call(who, note, { text: 'no' })).status).toBe(403);
    expect((await call('admin', note, { text: 'hello' })).status).toBe(200);
    expect(await (await call('viewer', note)).json()).toEqual({ text: 'hello' });
    expect((await call('admin', note, { text: '' })).status).toBe(400);
    await vi.waitFor(async () => {
      const rows = await sql`SELECT path FROM audit_log WHERE user_id=${users[0]}`;
      expect(rows.map((x) => x.path)).toEqual([`/api/v1/extensions${note}`]);
    });
  });

  it('lists itself without its files', async () => {
    expect(await (await call('viewer', '')).json()).toEqual([
      {
        id: 'example-notes',
        name: 'Example notes',
        version: '1.0.0',
        description: 'Keeps one note per project.',
        team: true,
      },
    ]);
  });

  it('keeps its migrations apart from core and applies each once', async () => {
    const core = await sql`SELECT max(version) AS v, count(*) AS n FROM schema_migrations`;
    await migrations.migrate();
    expect(await sql`SELECT version FROM ext_example_notes.extension_migrations`).toEqual([
      { version: 1 },
      { version: 2 },
    ]);
    expect(await sql`SELECT max(version) AS v, count(*) AS n FROM schema_migrations`).toEqual(core);
    expect((await sql`SELECT to_regclass('public.notes') AS t`)[0].t).toBeNull();
  });

  const toRunner = (path: string, body: object, token = process.env.RUNNER_TOKEN) =>
    fetch(`http://127.0.0.1:${process.env.PORT}/api/v1/runner/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('sends its command to the runner and takes the report from runners only', async () => {
    expect((await call('member', '/example-notes/scan', {}, 'POST')).status).toBe(403);
    expect((await call('admin', '/example-notes/scan', {}, 'POST')).status).toBe(202);
    const sent = await sql`SELECT payload FROM commands WHERE type='extension.example-notes.scan'`;
    expect(sent).toEqual([{ payload: { reason: 'asked' } }]);
    await sql`DELETE FROM commands WHERE type='extension.example-notes.scan'`;
    const report = 'extensions/example-notes/host';
    expect((await toRunner(report, { hostname: 'mac' }, 'x'.repeat(40))).status).toBe(401);
    expect((await toRunner(report, { hostname: 'mac' })).status).toBe(200);
    expect(
      await sql`SELECT hostname FROM ext_example_notes.hosts h
        JOIN runners r ON r.id = h.runner_id WHERE r.is_default`,
    ).toEqual([{ hostname: 'mac' }]);
  });

  describe('before a run starts', () => {
    const other = randomUUID();
    const runs: string[] = [];
    const queue = async (project: string, input: object = {}) => {
      const id = randomUUID();
      runs.push(id);
      await sql`INSERT INTO runs(id,project_id,provider,prompt,input)
        VALUES(${id},${project},'claude','go',${sql.json(input as never)})`;
      return id;
    };
    const setNote = (text: string) =>
      sql`INSERT INTO ext_example_notes.notes(project_id,text) VALUES(${projectId},${text})
        ON CONFLICT (project_id) DO UPDATE SET text=excluded.text`;
    const state = async (id: string) =>
      (await sql`SELECT status, reason, waiting_for, error FROM runs WHERE id=${id}`)[0];
    const launch = async (id: string) =>
      (await sql`SELECT payload FROM commands WHERE run_id=${id} AND type='launch'`)[0]?.payload;
    const dispatch = async () => {
      await toRunner('heartbeat', { protocolVersion: 1, providers: {}, activeRunIds: [] });
      await service.dispatch();
    };

    beforeAll(async () => {
      // Runs that other files left active would take the slots.
      await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
      await sql`INSERT INTO projects(id,name,path) VALUES(${other},'ext2',${'/test/' + other})`;
    });
    afterEach(async () => {
      await sql`UPDATE runs SET status='cancelled' WHERE id IN ${sql(runs)}`;
    });
    afterAll(async () => {
      await sql`DELETE FROM events WHERE run_id IN ${sql(runs)}`;
      await sql`DELETE FROM commands WHERE run_id IN ${sql(runs)}`;
      await sql`DELETE FROM runs WHERE id IN ${sql(runs)}`;
      await sql`DELETE FROM projects WHERE id=${other}`;
      await sql`DELETE FROM settings WHERE key='runner'`;
    });

    it('holds a run with its reason, lets the others go, and starts it once it may', async () => {
      await setNote('hold: the sandbox is busy');
      const held = await queue(projectId);
      const free = await queue(other);
      await dispatch();
      expect(await state(held)).toEqual({
        status: 'queued',
        reason: 'extension',
        waiting_for: 'Example notes: the sandbox is busy',
        error: null,
      });
      expect((await state(free)).status).toBe('dispatching');
      expect(await launch(free)).not.toHaveProperty('runEnv');
      await setNote('go');
      await dispatch();
      expect(await state(held)).toMatchObject({
        status: 'dispatching',
        reason: null,
        waiting_for: null,
      });
    });

    it('adds variables, instructions and never-allow rules to the launch only', async () => {
      await setNote('go');
      const id = await queue(projectId, {
        instructions: 'Be brief.',
        commandRules: { allow: ['ls:*'], deny: ['sudo:*'] },
        disallowedTools: ['Bash(sudo:*)'],
      });
      await dispatch();
      expect(await launch(id)).toMatchObject({
        runEnv: { EXAMPLE_NOTE: 'go' },
        instructions: 'Be brief.\n\nProject note: go',
        commandRules: { allow: ['ls:*'], deny: ['sudo:*', 'rm-notes:*'] },
        disallowedTools: ['Bash(sudo:*)', 'Bash(rm-notes:*)'],
      });
      const [{ input }] = await sql`SELECT input FROM runs WHERE id=${id}`;
      expect(input).toMatchObject({ instructions: 'Be brief.' });
      expect(input).not.toHaveProperty('runEnv');
    });

    it('ends a refused run as failed, with the reason', async () => {
      await setNote('refuse: production is read-only');
      const id = await queue(projectId);
      await dispatch();
      expect(await state(id)).toMatchObject({
        status: 'failed',
        error: 'Example notes: production is read-only',
      });
      expect(await launch(id)).toBeUndefined();
    });

    it('holds only its own run when it fails, with the error', async () => {
      await setNote('broken');
      const held = await queue(projectId);
      const free = await queue(other);
      await dispatch();
      expect(await state(held)).toMatchObject({
        status: 'queued',
        waiting_for: 'Example notes: relation "no_such_table" does not exist',
      });
      expect((await state(free)).status).toBe('dispatching');
    });
  });

  it('imports its team, then takes newer skill texts without making the agents again', async () => {
    const url = '/example-notes/team';
    const team = async () => (await call('viewer', url)).json();
    const post = (who: Who, path: string, body: object) => call(who, path, body, 'POST');
    const [own] = await sql`INSERT INTO skills(slug,description,content)
      VALUES('note-reading','mine','mine') RETURNING id`;
    const stateOf = async (name: string) =>
      (await team()).skills.find((x: { name: string }) => x.name === name);
    expect(await stateOf('note-reading')).toMatchObject({ state: 'yours', revision: null });
    expect(await stateOf('note-writing')).toMatchObject({ state: 'new' });
    const { importTeam } = await import('../apps/api/src/teams');
    const made = await importTeam({ content: (await team()).content, skills: ['note-reading'] });
    const agents = made.agents.map((x) => x.id);
    try {
      // Imported under another name, beside the person's own skill.
      expect(await stateOf('note-reading')).toMatchObject({
        state: 'same',
        slug: 'note-reading-2',
        revision: 1,
      });
      // An older text, as after an update of the extension.
      await sql`UPDATE skills SET content='old', revision=2 WHERE slug='note-reading-2'`;
      const changed = await stateOf('note-reading');
      expect(changed).toMatchObject({ state: 'different', revision: 2 });
      const take = (revision: number) => ({ skills: [{ name: 'note-reading', revision }] });
      expect((await post('member', `${url}/skills`, take(2))).status).toBe(403);
      expect((await post('admin', `${url}/skills`, take(1))).status).toBe(409);
      expect((await post('admin', `${url}/skills`, take(2))).status).toBe(201);
      expect(await stateOf('note-reading')).toMatchObject({ state: 'same', revision: 3 });
      expect((await sql`SELECT content FROM skills WHERE id=${own.id}`)[0].content).toBe('mine');
      const [{ n }] =
        await sql`SELECT count(*)::int AS n FROM agents WHERE name LIKE 'Note keeper%'`;
      expect(n).toBe(1);
    } finally {
      await sql`DELETE FROM agents WHERE id IN ${sql(agents)}`;
      await sql`DELETE FROM skill_revisions WHERE skill_id IN (SELECT id FROM skills WHERE slug LIKE 'note-%')`;
      await sql`DELETE FROM skills WHERE slug LIKE 'note-%'`;
    }
    expect((await call('viewer', '/other/team')).status).toBe(404);
  });

  it('names the file that fails and leaves the database as it was', async () => {
    await writeFile(path.join(folder, '0001_ok.up.sql'), 'CREATE TABLE fine(id int);');
    await writeFile(path.join(folder, '0002_bad.up.sql'), 'CREATE TABLE nope(id nothing);');
    const manifest = {
      id: 'broken',
      name: 'Broken',
      version: '1.0.0',
      description: '',
      apiVersion: 1,
    };
    await expect(migrations.migrate(sql, [{ manifest, migrations: folder }])).rejects.toThrow(
      /Extension broken, 0002_bad\.up\.sql: .*nothing/,
    );
    expect(await schemas()).toEqual(['ext_example_notes']);
  });

  it('goes with a restore, so an older backup finds nothing in its way', async () => {
    // What pg_dump --clean does to a core table; the extension's foreign key would refuse it.
    const cleanStep = 'ALTER TABLE projects DROP CONSTRAINT projects_pkey';
    await expect(sql.begin((s) => s.unsafe(cleanStep))).rejects.toThrow(/depend/);
    await sql.unsafe(dropExtensionSchemas);
    expect(await schemas()).toEqual([]);
    await migrations.migrate();
    expect(await schemas()).toEqual(['ext_example_notes']);
  });
});
