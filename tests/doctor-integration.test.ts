import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mcpTestsEnabled, startMcpApi } from './fixtures/mcp-api';

/** The real API process, so the runner token's reach is checked through the real middleware. */
describe.skipIf(!mcpTestsEnabled)('Doctor API on PostgreSQL (#145)', () => {
  let api: Awaited<ReturnType<typeof startMcpApi>>;
  let sql: any,
    base: string,
    cookie: string,
    session: Record<string, string>,
    runner: { authorization: string };
  const tag = randomUUID().slice(0, 6);
  const marker = `KEEP-PRIVATE-${tag}`;
  const ids = { seeded: '', archived: '', broken: '' };
  const doctor = (query = '', headers: object = runner) =>
    fetch(`${base}/api/v1/doctor${query}`, { headers: headers as HeadersInit });

  beforeAll(async () => {
    api = await startMcpApi();
    ({ sql, base, cookie, session } = api);
    runner = { authorization: `Bearer ${api.runnerToken}` };
    const tools = Array.from({ length: 60 }, (_, i) => `tool${i}`);
    const [server] = await sql`INSERT INTO mcp_servers(name,command,tools,env_refs)
      VALUES(${'doc-' + tag},'node',${tools},${sql.json({ API_KEY: 'DOCTOR_TEST_REF' })}) RETURNING id`;
    await sql`INSERT INTO settings(key,value) VALUES('agents', ${sql.json({ toolSearch: 'off' })})
      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`;
    const create = async (body: object) => {
      const res = await fetch(`${base}/api/v1/agents`, {
        method: 'POST',
        headers: { ...session, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(201);
      return (await res.json()).id as string;
    };
    ids.seeded = await create({
      name: `Doc${tag}`,
      runtime: 'claude',
      effort: 'max',
      runCapUsd: 2,
      instructions: marker + 'x'.repeat(10000),
      mcpGrants: [{ serverId: server.id, tools }],
    });
    ids.archived = await create({ name: `Old${tag}`, runtime: 'claude', effort: 'max' });
    await sql`UPDATE agents SET archived_at=now() WHERE id=${ids.archived}`;
    // An OpenRouter agent without a connection cannot launch, so the doctor skips it.
    const perms = {
      read: 'allow',
      write: 'deny',
      bash: 'deny',
      push: 'deny',
      merge: 'deny',
      external: 'ask',
    };
    [{ id: ids.broken }] = await sql`INSERT INTO agents(name,runtime,model,permissions)
      VALUES(${'Bad' + tag},'openrouter','openrouter/auto',${sql.json(perms)}) RETURNING id`;
  });
  afterAll(async () => {
    if (!api) return;
    await sql`DELETE FROM settings WHERE key='agents'`;
    await api.stop();
  });

  it('finds exactly effort, MCP load and long instructions for the seeded agent', async () => {
    const res = await doctor(`?agentId=${ids.seeded}`);
    expect(res.status).toBe(200);
    const text = await res.text();
    const { findings, skipped } = JSON.parse(text);
    expect(skipped).toEqual([]);
    expect(findings.map((f: any) => f.ruleId).sort()).toEqual([
      'effort-max-default',
      'instructions-long',
      'mcp-tool-load',
    ]);
    const by = (id: string) => findings.find((f: any) => f.ruleId === id);
    expect(by('mcp-tool-load').evidence).toEqual({
      tools: 60,
      servers: 1,
      unknownServers: 0,
      threshold: 40,
    });
    expect(by('instructions-long').evidence.characters).toBe(marker.length + 10000);
    expect(by('effort-max-default').fix).toEqual({ kind: 'patch', patch: { effort: 'high' } });
    // No instructions text, refs or tokens in the response.
    expect(text).not.toContain(marker);
    expect(text).not.toContain('DOCTOR_TEST_REF');
    expect(text).not.toContain(api.runnerToken);
  });

  it('measures completed runs: unused server and skill, heavy context, cache misses, light work', async () => {
    const [server] = await sql`INSERT INTO mcp_servers(name,command,tools)
      VALUES(${'m-' + tag},'node',${['a']}) RETURNING id`;
    const [idle] = await sql`INSERT INTO mcp_servers(name,command,tools)
      VALUES(${'i-' + tag},'node',${['a']}) RETURNING id`;
    const content = (slug: string) => `---\nname: ${slug}\ndescription: d\n---\nbody`;
    const skill = async (slug: string) =>
      (
        await sql`INSERT INTO skills(slug,description,content)
        VALUES(${slug},'d',${content(slug)}) RETURNING id`
      )[0].id as string;
    const used = await skill(`used-${tag}`);
    const unused = await skill(`unused-${tag}`);
    const created = await fetch(`${base}/api/v1/agents`, {
      method: 'POST',
      headers: { ...session, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Meas${tag}`,
        runtime: 'claude',
        model: 'opus',
        runCapUsd: 2,
        skillIds: [used, unused],
        mcpGrants: [
          { serverId: server.id, tools: null },
          { serverId: idle.id, tools: null },
        ],
      }),
    });
    const agentId = (await created.json()).id as string;
    const [project] = await sql`INSERT INTO projects(name,path)
      VALUES(${'p-' + tag},${'/tmp/doctor-' + tag}) RETURNING id`;
    const input = sql.json({
      model: 'opus',
      configHash: 'h',
      baselineContextTokens: 50000,
      mcpServers: [{ name: 'm-' + tag }, { name: 'i-' + tag }],
      skills: [{ slug: `used-${tag}` }, { slug: `unused-${tag}` }],
    });
    for (let i = 0; i < 10; i++) {
      const runId = randomUUID();
      await sql`INSERT INTO runs(id,project_id,agent_id,provider,prompt,status,input)
        VALUES(${runId},${project.id},${agentId},'claude','x','completed',${input})`;
      await sql`INSERT INTO run_usage(run_id,source,model,input_tokens,output_tokens,
          cache_read_tokens,reported,billing,event_id,event_sequence)
        VALUES(${runId},'s','opus',900,100,100,${sql.json({})},'api',${randomUUID()},1)`;
      const calls = [
        { phase: 'started', name: `mcp__m-${tag}__a` },
        { phase: 'started', name: 'Skill', input: { skill: `used-${tag}` } },
      ];
      for (const [n, data] of calls.entries())
        await sql`INSERT INTO events(id,run_id,source_id,sequence,type,data)
          VALUES(${randomUUID()},${runId},${runId},${n},'tool',${sql.json(data)})`;
    }
    const measured = async () => {
      const { findings } = await (await doctor(`?agentId=${agentId}`)).json();
      return Object.fromEntries(findings.map((f: any) => [f.ruleId, f]));
    };
    const by = await measured();
    expect(Object.keys(by).sort()).toEqual([
      'cache-misses',
      'context-heavy',
      'heavy-model-light-work',
      'unused-mcp-server',
      'unused-skill',
    ]);
    expect(by['unused-mcp-server'].fix).toEqual({ kind: 'remove-mcp-grant', server: 'i-' + tag });
    expect(by['unused-skill'].evidence).toEqual({ skill: `unused-${tag}`, runs: 10 });
    expect(by['heavy-model-light-work'].evidence).toMatchObject({
      toolCalls: 2,
      outputTokens: 100,
    });
    expect(by['cache-misses'].evidence.cacheHitPercent).toBe(10);
    // Fixes that name a target resolve it to the grant or skill by name (#145c).
    const fix = async (ruleId: string, target: string) =>
      fetch(`${base}/api/v1/doctor/fix`, {
        method: 'POST',
        headers: { ...session, 'content-type': 'application/json' },
        body: JSON.stringify({ ruleId, agentId, target }),
      });
    expect((await fix('unused-mcp-server', 'm-' + tag)).status).toBe(404);
    expect((await fix('unused-mcp-server', 'i-' + tag)).status).toBe(200);
    const skillFix = await (await fix('unused-skill', `unused-${tag}`)).json();
    const grants = async () =>
      (await sql`SELECT count(*)::int AS n FROM agent_mcp_grants WHERE agent_id=${agentId}`)[0].n;
    const skills = async () =>
      (await sql`SELECT skill_id FROM agent_skills WHERE agent_id=${agentId}`).map(
        (r: any) => r.skill_id,
      );
    expect(await grants()).toBe(1);
    expect(await skills()).toEqual([used]);
    const undone = await fetch(`${base}/api/v1/doctor/undo`, {
      method: 'POST',
      headers: { ...session, 'content-type': 'application/json' },
      body: JSON.stringify(skillFix),
    });
    expect(undone.status).toBe(200);
    expect((await skills()).sort()).toEqual([used, unused].sort());
    // Past retention the tool events may be gone, so nothing that needs them is claimed.
    await sql`UPDATE runs SET created_at = now() - interval '400 days' WHERE agent_id=${agentId}`;
    expect(Object.keys(await measured()).sort()).toEqual(['cache-misses', 'context-heavy']);
  });

  it('leaves archived agents out and reports an agent that cannot launch as skipped', async () => {
    const all = await (await doctor('', { cookie })).json();
    expect(all.findings.some((f: any) => f.agentId === ids.archived)).toBe(false);
    expect(all.skipped.some((x: any) => x.agentId === ids.archived)).toBe(false);
    expect(all.skipped).toContainEqual({
      agentId: ids.broken,
      agentName: 'Bad' + tag,
      reason: 'OpenRouter agents need an OpenRouter connection',
    });
    expect(all.findings.some((f: any) => f.agentId === ids.seeded)).toBe(true);
    expect((await doctor('?agentId=nope')).status).toBe(400);
  });

  it('accepts the runner token for GET /api/v1/doctor only', async () => {
    const status = async (path: string, init: RequestInit = {}) =>
      (await fetch(`${base}/api/v1${path}`, { ...init, headers: runner })).status;
    expect(await status('/doctor')).toBe(200);
    expect(await status(`/doctor?agentId=${ids.seeded}&x=/state`)).toBe(200);
    expect((await doctor('', {})).status).toBe(401);
    expect((await doctor('', { authorization: 'Bearer wrong' })).status).toBe(401);
    for (const path of [
      '/doctor/',
      '/Doctor',
      '/DOCTOR',
      '/doctor/x',
      '/state',
      '/agents',
      '/budgets',
    ])
      expect(await status(path), path).toBe(401);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])
      expect(await status('/doctor', { method }), method).toBe(401);
    for (const path of ['/doctor/fix', '/doctor/undo', '/doctor/dismiss'])
      expect(await status(path, { method: 'POST' }), path).toBe(401);
    // The runner's own routes are unchanged.
    expect(await status('/runner/commands')).toBe(200);
  });

  it('turns the runner CLAUDE.md report into a project finding (#145d)', async () => {
    const [project] = await sql`INSERT INTO projects(name,path)
      VALUES(${'md-' + tag},${'/tmp/md-' + tag}) RETURNING id`;
    const listed = await fetch(`${base}/api/v1/runner/projects`, { headers: runner });
    expect(await listed.json()).toContainEqual({ id: project.id, path: '/tmp/md-' + tag });
    expect((await fetch(`${base}/api/v1/runner/projects`, { headers: { cookie } })).status).toBe(
      401,
    );
    const post = (body: object, headers: object = runner) =>
      fetch(`${base}/api/v1/runner/project-files`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' } as HeadersInit,
        body: JSON.stringify(body),
      });
    const report = {
      projects: [
        { projectId: project.id, lines: 301, characters: 900 },
        { projectId: randomUUID(), lines: 999, characters: 99_999 },
      ],
      errors: [`token=${marker}`],
    };
    expect((await post(report, { cookie })).status).toBe(401);
    expect((await post({ projects: [{ projectId: 'x' }], errors: [] })).status).toBe(400);
    expect((await post(report)).status).toBe(200);
    const [stored] = await sql`SELECT value FROM settings WHERE key='projectFiles'`;
    expect(JSON.stringify(stored.value)).not.toContain(marker);
    const md = (all: any) => all.findings.filter((f: any) => f.ruleId === 'claude-md-long');
    const [finding, ...rest] = md(await (await doctor()).json());
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ severity: 'warn', projectName: 'md-' + tag });
    expect(finding.agentId).toBeUndefined();
    expect(finding.evidence).toMatchObject({ lines: 301, characters: 900 });
    expect(md(await (await doctor(`?agentId=${ids.seeded}`)).json())).toEqual([]);
    await sql`DELETE FROM projects WHERE id=${project.id}`;
    expect(md(await (await doctor()).json())).toEqual([]);
    await sql`DELETE FROM settings WHERE key='projectFiles'`;
  });

  it('fixes effort, records it, undoes it, and refuses Undo after another change', async () => {
    const post = (path: string, body: object) =>
      fetch(`${base}/api/v1/doctor/${path}`, {
        method: 'POST',
        headers: { ...session, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const effort = async () =>
      (await sql`SELECT effort FROM agents WHERE id=${ids.seeded}`)[0].effort;
    const ref = { ruleId: 'effort-max-default', agentId: ids.seeded };
    const fixed = await post('fix', ref);
    expect(fixed.status).toBe(200);
    const { activityId } = await fixed.json();
    expect(await effort()).toBe('high');
    const [event] = await sql`SELECT type, data FROM events WHERE id=${activityId}`;
    expect(event.type).toBe('doctor');
    expect(event.data).toMatchObject({ action: 'fix', before: { effort: 'max' } });
    // The finding is gone, so a second fix finds nothing.
    expect((await post('fix', ref)).status).toBe(404);
    expect((await post('undo', { activityId })).status).toBe(200);
    expect(await effort()).toBe('max');
    // Undo again: the agent changed since the fix (the Undo itself).
    expect((await post('undo', { activityId })).status).toBe(409);

    const again = await (await post('fix', ref)).json();
    await fetch(`${base}/api/v1/agents/${ids.seeded}`, {
      method: 'PATCH',
      headers: { ...session, 'content-type': 'application/json' },
      body: JSON.stringify({ runCapUsd: 3 }),
    });
    const refused = await post('undo', { activityId: again.activityId });
    expect(refused.status).toBe(409);
    expect(await effort()).toBe('high');

    expect((await post('fix', { ruleId: 'instructions-long', agentId: ids.seeded })).status).toBe(
      400,
    );
    expect((await post('fix', { ruleId: 'x', agentId: 'nope' })).status).toBe(400);
    expect((await post('undo', { activityId: randomUUID() })).status).toBe(404);
  });

  it('hides a dismissed finding until the agent changes, keeping thresholds', async () => {
    const rules = async () =>
      (await (await doctor(`?agentId=${ids.seeded}`)).json()).findings.map((f: any) => f.ruleId);
    await sql`INSERT INTO settings(key,value) VALUES('doctor', ${sql.json({ thresholds: { mcpTools: 40 } })})
      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`;
    const res = await fetch(`${base}/api/v1/doctor/dismiss`, {
      method: 'POST',
      headers: { ...session, 'content-type': 'application/json' },
      body: JSON.stringify({ ruleId: 'instructions-long', agentId: ids.seeded }),
    });
    expect(res.status).toBe(200);
    expect(await rules()).not.toContain('instructions-long');
    expect(await rules()).toContain('mcp-tool-load');
    const [row] = await sql`SELECT value FROM settings WHERE key='doctor'`;
    expect(row.value.thresholds).toEqual({ mcpTools: 40 });
    await fetch(`${base}/api/v1/agents/${ids.seeded}`, {
      method: 'PATCH',
      headers: { ...session, 'content-type': 'application/json' },
      body: JSON.stringify({ runCapUsd: 4 }),
    });
    expect(await rules()).toContain('instructions-long');
    await sql`DELETE FROM settings WHERE key='doctor'`;
  });
});
