import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { defaultPermissions } from '../packages/shared/src/index';
// Opt-in like integration.test.ts: rolls the dedicated _test database back and forth.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
describe.skipIf(!enabled)('Agent configuration on PostgreSQL', () => {
  let sql: any, migrations: any, agents: any, service: any;
  let projectId: string;
  const skillSlug = () => 'agent-skill-' + randomUUID().slice(0, 8);
  const newSkill = async () =>
    service.saveSkill(`---\nname: ${skillSlug()}\ndescription: Fixture\n---\nBody`);
  const mcpServer = async (name: string) =>
    (
      await sql`INSERT INTO mcp_servers(name,command) VALUES(${name + '-' + randomUUID().slice(0, 8)},'npx') RETURNING id,name`
    )[0];
  // An agent migrated from a preset by 0002; the presets table itself is gone since 0015.
  const legacyAgent = async (runtime: string, instructions: string) =>
    (
      await sql`INSERT INTO agents(name,runtime,instructions,permissions,source_preset_id) VALUES(${'Legacy ' + randomUUID().slice(0, 8)},${runtime},${instructions},${sql.json(defaultPermissions)},${randomUUID()}) RETURNING id, source_preset_id AS "presetId"`
    )[0];
  const schemaSnapshot = async () => [
    ...(await sql`SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position`),
    ...(await sql`SELECT conrelid::regclass::text tbl,conname,pg_get_constraintdef(oid) def FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY 1,2`),
    ...(await sql`SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY 1`),
  ];
  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    migrations = await import('../apps/api/src/migrate');
    await migrations.migrate();
    agents = await import('../apps/api/src/agents');
    service = await import('../apps/api/src/service');
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('turns presets of a v1 database into agents once', async () => {
    await migrations.rollback(1);
    expect((await sql`SELECT to_regclass('agents') t`)[0].t).toBeNull();
    // Raw SQL: the Drizzle schema names columns (skills.global) a v1 database lacks.
    const slug = skillSlug();
    const [kept] =
      await sql`INSERT INTO skills(slug,description,content) VALUES(${slug},'Fixture',${`---\nname: ${slug}\ndescription: Fixture\n---\nBody`}) RETURNING id`;
    const presetA = randomUUID(),
      presetB = randomUUID();
    const data = (provider: string, skillIds: string[]) => ({
      name: 'Preset ' + provider,
      provider,
      model: 'sonnet',
      instructions: 'Be careful',
      skillIds,
    });
    await sql`INSERT INTO presets(id,name,data) VALUES(${presetA},'Reviewer',${sql.json(data('claude', [kept.id, randomUUID()]))}),(${presetB},'Coder',${sql.json(data('codex', []))})`;
    await migrations.migrate();
    await migrations.migrate();
    const rows =
      await sql`SELECT * FROM agents WHERE source_preset_id IN (${presetA},${presetB}) ORDER BY name`;
    expect(
      rows.map((x: any) => [x.name, x.runtime, x.role, x.department_id, x.connection_id]),
    ).toEqual([
      ['Coder', 'codex', 'Agent', null, null],
      ['Reviewer', 'claude', 'Agent', null, null],
    ]);
    expect(rows[1]).toMatchObject({ model: 'sonnet', instructions: 'Be careful' });
    expect(rows[1].permissions).toEqual({
      read: 'allow',
      write: 'allow',
      bash: 'ask',
      push: 'deny',
      merge: 'deny',
      external: 'ask',
    });
    const skills = await sql`SELECT skill_id FROM agent_skills WHERE agent_id=${rows[1].id}`;
    expect(skills.map((x: any) => x.skill_id)).toEqual([kept.id]);
    expect((await sql`SELECT to_regclass('presets') t`)[0].t).toBeNull();

    // 0015 down restores presets from their agents; up refuses while one has no agent.
    await migrations.rollback(14);
    const [restored] = await sql`SELECT name,data FROM presets WHERE id=${presetA}`;
    expect(restored).toMatchObject({
      name: 'Reviewer',
      data: { provider: 'claude', model: 'sonnet' },
    });
    expect(restored.data.skillIds).toEqual([kept.id]);
    const orphan = randomUUID();
    await sql`INSERT INTO presets(id,name,data) VALUES(${orphan},'Orphan','{}')`;
    await expect(migrations.migrate()).rejects.toThrow(
      'Every preset must have an agent before presets is dropped',
    );
    expect((await sql`SELECT to_regclass('presets') t`)[0].t).toBe('presets');
    await sql`DELETE FROM presets WHERE id=${orphan}`;
    await migrations.migrate();
    expect((await sql`SELECT to_regclass('presets') t`)[0].t).toBeNull();
  });

  it('rolls back to nothing and re-applies to the same schema', async () => {
    const before = await schemaSnapshot();
    await migrations.rollback(0);
    expect(
      (
        await sql`SELECT count(*)::int c FROM information_schema.tables WHERE table_schema='public'`
      )[0].c,
    ).toBe(1);
    await migrations.migrate();
    expect(await schemaSnapshot()).toEqual(before);
    process.env.NODE_ENV = 'production';
    await expect(migrations.rollback(0)).rejects.toThrow('NODE_ENV=production');
    process.env.NODE_ENV = 'test';
  });

  it('turns string MCP grants into registry servers and back', async () => {
    await migrations.rollback(8);
    const { defaultPermissions: p } = await import('../packages/shared/src/index');
    const [a, b] =
      await sql`INSERT INTO agents(name,runtime,permissions) VALUES ('Grant A','claude',${sql.json(p)}),('Grant B','codex',${sql.json(p)}) RETURNING id`;
    const name = 'legacy-' + randomUUID().slice(0, 8);
    await sql`INSERT INTO agent_mcp_grants(agent_id,server,tools) VALUES
      (${a.id},${name},${['search']}),(${b.id},${name},NULL),(${b.id},'Odd Name / kept',NULL)`;
    await migrations.migrate();
    const odd = 'Odd Name / kept';
    const servers = Object.fromEntries(
      (
        await sql`SELECT id,name,source,command,enabled FROM mcp_servers WHERE name IN (${name},${odd})`
      ).map((x: any) => [x.name, x]),
    );
    for (const server of [servers[name], servers[odd]])
      expect(server).toMatchObject({ source: 'migrated', command: null, enabled: true });
    const sorted = (rows: any[]) => rows.map((x) => JSON.stringify(x)).sort();
    const grants =
      await sql`SELECT agent_id,server_id,tools FROM agent_mcp_grants WHERE agent_id IN (${a.id},${b.id})`;
    expect(sorted([...grants])).toEqual(
      sorted([
        { agent_id: a.id, server_id: servers[name].id, tools: ['search'] },
        { agent_id: b.id, server_id: servers[name].id, tools: null },
        { agent_id: b.id, server_id: servers[odd].id, tools: null },
      ]),
    );
    await migrations.rollback(8);
    expect((await sql`SELECT to_regclass('mcp_servers') t`)[0].t).toBeNull();
    const restored =
      await sql`SELECT agent_id,server,tools FROM agent_mcp_grants WHERE agent_id IN (${a.id},${b.id})`;
    expect(sorted([...restored])).toEqual(
      sorted([
        { agent_id: a.id, server: name, tools: ['search'] },
        { agent_id: b.id, server: name, tools: null },
        { agent_id: b.id, server: odd, tools: null },
      ]),
    );
    await sql`DELETE FROM agent_mcp_grants WHERE agent_id IN (${a.id},${b.id})`;
    await sql`UPDATE agents SET archived_at=now() WHERE id IN (${a.id},${b.id})`;
    await migrations.migrate();
  });

  it('creates, replaces nested sets, and archives an agent', async () => {
    const [one, two] = [await newSkill(), await newSkill()];
    const github = await mcpServer('github');
    const [department] =
      await sql`INSERT INTO departments(name) VALUES(${'Eng ' + randomUUID()}) RETURNING id`;
    const created = await agents.createAgent({
      name: 'Atlas',
      runtime: 'claude',
      model: 'opus',
      departmentId: department.id,
      budgetMonthlyUsd: 20,
      runCapUsd: 2.5,
      subagents: [{ slug: 'explorer', description: 'Reads code', model: 'haiku' }],
      skillIds: [one.id, two.id],
      mcpGrants: [{ serverId: github.id, tools: ['create_pr'] }],
    });
    expect(created.mcpGrants).toEqual([{ serverId: github.id, tools: ['create_pr'] }]);
    expect(created).toMatchObject({
      budgetMonthlyUsd: 20,
      runCapUsd: 2.5,
      departmentId: department.id,
    });
    expect(created.skillIds.sort()).toEqual([one.id, two.id].sort());
    const updated = await agents.updateAgent(created.id, {
      subagents: [
        { slug: 'tester', description: 'Runs tests' },
        { slug: 'writer', description: 'Writes docs', tools: ['Read'] },
      ],
      skillIds: [two.id],
      mcpGrants: [],
    });
    expect(updated.subagents.map((x: any) => x.slug)).toEqual(['tester', 'writer']);
    expect(updated.subagents[0]).toMatchObject({ model: null, tools: null });
    expect(updated.skillIds).toEqual([two.id]);
    expect(updated.mcpGrants).toEqual([]);
    const renamed = await agents.updateAgent(created.id, { name: 'Atlas 2' });
    expect(renamed.skillIds).toEqual([two.id]);
    expect(renamed.subagents).toHaveLength(2);
    const archived = await agents.archiveAgent(created.id);
    expect(archived.archivedAt).toBeInstanceOf(Date);
    await expect(agents.updateAgent(created.id, { name: 'x' })).rejects.toThrow('archived');
    await expect(agents.getAgent(randomUUID())).rejects.toBeInstanceOf(agents.NotFoundError);
  });

  it('keeps the monthly budget fields as a facade over the agent budget row', async () => {
    const row = async (id: string) =>
      sql`SELECT limit_usd::float8 l, warn_pct w FROM budgets WHERE scope='agent' AND period='month' AND scope_id=${id}`;
    const created = await agents.createAgent({ name: 'Purse', runtime: 'claude' });
    expect(created).toMatchObject({ budgetMonthlyUsd: null, budgetWarnPct: 80 });
    expect(await row(created.id)).toEqual([]);
    const set = await agents.updateAgent(created.id, { budgetMonthlyUsd: 30, budgetWarnPct: 60 });
    expect(set).toMatchObject({ budgetMonthlyUsd: 30, budgetWarnPct: 60 });
    expect(await row(created.id)).toEqual([{ l: 30, w: 60 }]);
    const renamed = await agents.updateAgent(created.id, { name: 'Purse 2' });
    expect(renamed).toMatchObject({ budgetMonthlyUsd: 30, budgetWarnPct: 60 });
    expect(await row(created.id)).toEqual([{ l: 30, w: 60 }]);
    await agents.updateAgent(created.id, { budgetMonthlyUsd: null });
    expect(await row(created.id)).toEqual([]);
    expect(await agents.getAgent(created.id)).toMatchObject({ budgetMonthlyUsd: null });
    await agents.archiveAgent(created.id);
  });

  it('rejects invalid agents and reporting cycles', async () => {
    for (const [body, message] of [
      [{ name: 'x', runtime: 'gemini' }, 'Invalid option'],
      [{ name: 'x', runtime: 'claude', model: 'gpt 5.5' }, 'not available'],
      [{ name: 'x', runtime: 'claude', budgetMonthlyUsd: -1 }, 'negative'],
      [{ name: 'x', runtime: 'claude', budgetMonthlyUsd: 1, runCapUsd: 2 }, 'run cap'],
      [{ name: 'x', runtime: 'claude', reportsTo: randomUUID() }, 'Manager agent not found'],
      [{ name: 'x', runtime: 'claude', skillIds: [randomUUID()] }, 'skills are missing'],
      [
        { name: 'x', runtime: 'claude', mcpGrants: [{ serverId: randomUUID() }] },
        'MCP server not found',
      ],
    ] as const)
      await expect(agents.createAgent(body)).rejects.toThrow(message);
    const lead = await agents.createAgent({ name: 'Lead', runtime: 'claude' });
    const dev = await agents.createAgent({ name: 'Dev', runtime: 'codex', reportsTo: lead.id });
    const intern = await agents.createAgent({
      name: 'Intern',
      runtime: 'codex',
      reportsTo: dev.id,
    });
    await expect(agents.updateAgent(lead.id, { reportsTo: intern.id })).rejects.toThrow('cycle');
    await expect(agents.updateAgent(lead.id, { reportsTo: lead.id })).rejects.toThrow('cycle');
    const [connection] =
      await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'Key ' + randomUUID()},'anthropic_key','ANTHROPIC_API_KEY') RETURNING id`;
    await expect(agents.updateAgent(dev.id, { connectionId: connection.id })).rejects.toThrow(
      'cannot run codex agents',
    );
  });

  it('seeds the default departments', async () => {
    const names = (await sql`SELECT name FROM departments ORDER BY sort`).map((x: any) => x.name);
    expect(names).toEqual(
      expect.arrayContaining(['Engineering', 'QA', 'Code Review', 'Marketing', 'Sales', 'Support']),
    );
  });

  it('refuses duplicate active names and reporting cycles at their field', async () => {
    const issues = (p: Promise<unknown>) =>
      p.then(
        () => [],
        (e: any) => e.issues,
      );
    const twin = await agents.createAgent({ name: 'Twin', runtime: 'claude' });
    expect(await issues(agents.createAgent({ name: 'twin', runtime: 'codex' }))).toEqual([
      { code: 'custom', path: ['name'], message: 'Another agent is already called twin' },
    ]);
    expect((await agents.updateAgent(twin.id, { name: 'TWIN' })).name).toBe('TWIN');
    const other = await agents.createAgent({ name: 'Other', runtime: 'claude' });
    expect((await issues(agents.updateAgent(other.id, { name: 'Twin' })))[0].path).toEqual([
      'name',
    ]);
    await agents.archiveAgent(twin.id);
    expect((await agents.createAgent({ name: 'Twin', runtime: 'claude' })).name).toBe('Twin');

    const a = await agents.createAgent({ name: 'Cycle A', runtime: 'claude' });
    const b = await agents.createAgent({ name: 'Cycle B', runtime: 'claude', reportsTo: a.id });
    expect(await issues(agents.updateAgent(a.id, { reportsTo: b.id }))).toEqual([
      { code: 'custom', path: ['reportsTo'], message: 'Reporting lines cannot form a cycle' },
    ]);
  });

  describe('launches', () => {
    beforeAll(async () => {
      projectId = randomUUID();
      await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'agents',${'/test/' + projectId})`;
    });
    it('stores the agent and carries its permissions and connection reference', async () => {
      const skill = await newSkill();
      const docs = await mcpServer('docs');
      const [connection] =
        await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'Key ' + randomUUID()},'anthropic_key','CREWFLOOR_TEST_KEY') RETURNING id,name`;
      const agent = await agents.createAgent({
        name: 'Runner',
        runtime: 'claude',
        model: 'sonnet',
        instructions: 'Agent rules',
        connectionId: connection.id,
        skillIds: [skill.id],
        subagents: [{ slug: 'reviewer', description: 'Reviews', model: 'haiku', tools: ['Read'] }],
        mcpGrants: [{ serverId: docs.id, tools: null }],
        permissions: {
          read: 'allow',
          write: 'ask',
          bash: 'deny',
          push: 'deny',
          merge: 'deny',
          external: 'deny',
        },
      });
      const body = { projectId, prompt: 'Fixture only', agentId: agent.id, model: 'opus' };
      const key = randomUUID();
      const run = await service.enqueueRun(body, key);
      expect((await service.enqueueRun(body, key)).id).toBe(run.id);
      expect(run).toMatchObject({ agentId: agent.id, provider: 'claude' });
      expect(run.input).toMatchObject({
        model: 'opus',
        instructions: 'Agent rules',
        permissions: agent.permissions,
        connection: {
          name: connection.name,
          kind: 'anthropic_key',
          credentialRef: 'CREWFLOOR_TEST_KEY',
          baseUrl: null,
        },
        subagents: [
          {
            slug: 'reviewer',
            description: 'Reviews',
            instructions: '',
            model: 'haiku',
            tools: ['Read'],
          },
        ],
        mcpServers: [
          {
            name: docs.name,
            transport: 'stdio',
            command: 'npx',
            args: [],
            url: null,
            envRefs: {},
            headerRefs: {},
            bearerTokenRef: null,
            tools: null,
          },
        ],
        mcpUnconfigured: [],
      });
      expect(run.input.skills.map((x: any) => x.slug)).toEqual([skill.slug]);
      await expect(
        service.enqueueRun({ ...body, provider: 'codex' }, randomUUID()),
      ).rejects.toThrow('This agent runs on claude');
      await agents.archiveAgent(agent.id);
      await expect(service.enqueueRun(body, randomUUID())).rejects.toThrow('archived');
    });
    it("carries the agent's effort, a launch override, and refuses an unknown level", async () => {
      const agent = await agents.createAgent({
        name: 'Thinker',
        runtime: 'claude',
        effort: 'high',
      });
      const body = { projectId, prompt: 'Fixture only', agentId: agent.id };
      expect((await service.enqueueRun(body)).input.effort).toBe('high');
      expect((await service.enqueueRun({ ...body, effort: 'low' })).input.effort).toBe('low');
      await expect(service.enqueueRun({ ...body, effort: 'ultra' })).rejects.toThrow(
        'Effort "ultra" is not available for claude',
      );
      await expect(
        service.enqueueRun({ projectId, provider: 'codex', prompt: 'x', effort: 'nope' }),
      ).rejects.toThrow('Effort "nope" is not available for codex');
    });
    it('leaves a launch without an agent unchanged', async () => {
      const body = {
        projectId,
        provider: 'codex',
        prompt: 'Fixture only',
        model: '',
        baseRef: 'HEAD',
        skillIds: [],
      };
      const run = await service.enqueueRun(body);
      expect(run.agentId).toBeNull();
      expect(run.input).toEqual({
        ...body,
        instructions: '',
        skills: [],
        configHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
    });
    it('resolves presetId to its agent and keeps the form provider', async () => {
      const agent = await legacyAgent('claude', 'Preset rules');
      const run = await service.enqueueRun({
        projectId,
        provider: 'codex',
        prompt: 'Fixture',
        presetId: agent.presetId,
      });
      expect(run).toMatchObject({ agentId: agent.id, provider: 'codex' });
      expect(run.input.instructions).toBe('Preset rules');
    });
    it('still fires a legacy schedule that carries presetId', async () => {
      await sql`UPDATE schedules SET enabled=false`;
      const agent = await legacyAgent('claude', 'Preset rules');
      const id = randomUUID();
      const launch = { projectId, provider: 'codex', prompt: 'Nightly', presetId: agent.presetId };
      await sql`INSERT INTO schedules(id,name,data,next_at) VALUES(${id},'fixture',${sql.json({ kind: 'once', launch })},${new Date(Date.now() - 1000)})`;
      await service.scheduleTick();
      const [run] = await sql`SELECT * FROM runs WHERE schedule_id=${id}`;
      expect(run).toMatchObject({ agent_id: agent.id, provider: 'codex' });
      expect(run.input.instructions).toBe('Preset rules');
    });
    it('launches an OpenRouter agent only with its OpenRouter connection', async () => {
      const [connection] =
        await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'Router ' + randomUUID()},'openrouter_key','CREWFLOOR_TEST_OR_KEY') RETURNING id`;
      const agent = await agents.createAgent({
        name: 'Router ' + randomUUID().slice(0, 8),
        runtime: 'openrouter',
        model: 'openai/gpt-test',
        connectionId: connection.id,
      });
      const body = { projectId, prompt: 'Fixture only', agentId: agent.id };
      const key = randomUUID();
      const run = await service.enqueueRun(body, key);
      expect(run).toMatchObject({ agentId: agent.id, provider: 'openrouter' });
      expect(run.input).toMatchObject({ provider: 'openrouter', model: 'openai/gpt-test' });
      // Idempotent replay and retry both re-parse the stored input.
      expect((await service.enqueueRun(body, key)).id).toBe(run.id);
      expect((await service.enqueueRun(run.input, randomUUID())).provider).toBe('openrouter');

      const bare = await agents.createAgent({
        name: 'Bare ' + randomUUID().slice(0, 8),
        runtime: 'openrouter',
        model: 'openai/gpt-test',
      });
      await expect(
        service.enqueueRun({ projectId, prompt: 'x', agentId: bare.id }, randomUUID()),
      ).rejects.toThrow('OpenRouter agents need an OpenRouter connection');
      await expect(
        service.enqueueRun({ projectId, prompt: 'x', provider: 'openrouter' }, randomUUID()),
      ).rejects.toThrow('OpenRouter runs need an agent with an OpenRouter connection');
    });
    it('refuses a preset launch that moves an agent on or off OpenRouter', async () => {
      const agent = await legacyAgent('claude', '');
      await expect(
        service.enqueueRun(
          { projectId, provider: 'openrouter', prompt: 'x', presetId: agent.presetId },
          randomUUID(),
        ),
      ).rejects.toThrow('This agent runs on claude');
      await sql`UPDATE agents SET runtime='openrouter' WHERE id=${agent.id}`;
      await expect(
        service.enqueueRun(
          { projectId, provider: 'codex', prompt: 'x', presetId: agent.presetId },
          randomUUID(),
        ),
      ).rejects.toThrow('This agent runs on openrouter');
    });
    describe('skill pins', () => {
      const body = (name: string, text: string) =>
        `---\nname: ${name}\ndescription: Fixture\n---\n${text}`;
      const twoRevisions = async () => {
        const name = skillSlug();
        const skill = await service.saveSkill(body(name, 'One'));
        await service.saveSkill(body(name, 'Two'), skill.id, 1);
        return skill;
      };
      it('stores a pin, drops it with the skill and refuses a missing revision', async () => {
        const skill = await twoRevisions();
        const agent = await agents.createAgent({
          name: 'Pinned',
          runtime: 'claude',
          skillIds: [skill.id],
          skillPins: { [skill.id]: 1 },
        });
        expect((await agents.getAgent(agent.id)).skillPins).toEqual({ [skill.id]: 1 });
        expect((await agents.updateAgent(agent.id, { skillPins: {} })).skillPins).toEqual({});
        await agents.updateAgent(agent.id, { skillPins: { [skill.id]: 2 } });
        expect((await agents.updateAgent(agent.id, { skillIds: [] })).skillPins).toEqual({});
        const refused = await agents
          .updateAgent(agent.id, { skillIds: [skill.id], skillPins: { [skill.id]: 9 } })
          .catch((e: any) => e);
        expect(refused.issues).toEqual([
          expect.objectContaining({ path: ['skillPins'], message: 'Skill revision not found' }),
        ]);
        await agents.archiveAgent(agent.id);
      });
      it('launches the pinned revision, keeps queued and continued runs on their snapshot', async () => {
        const skill = await twoRevisions();
        const pinned = await agents.createAgent({
          name: 'On v1',
          runtime: 'claude',
          skillIds: [skill.id],
          skillPins: { [skill.id]: 1 },
        });
        const latest = await agents.createAgent({
          name: 'On latest',
          runtime: 'claude',
          skillIds: [skill.id],
        });
        const launch = (agentId: string) => ({ projectId, prompt: 'Fixture', agentId });
        const run = await service.enqueueRun(launch(pinned.id));
        expect(run.input.skills).toEqual([
          { slug: skill.slug, content: expect.stringContaining('One'), revision: 1 },
        ]);
        const fresh = await service.enqueueRun(launch(latest.id));
        expect(fresh.input.skills[0]).toMatchObject({ revision: 2 });
        expect(fresh.input.skills[0].content).toContain('Two');

        await service.saveSkill(body(skill.slug, 'Three'), skill.id, 2);
        const [queued] = await sql`SELECT input FROM runs WHERE id=${fresh.id}`;
        expect(queued.input.skills[0].content).toContain('Two');
        // A continuation reuses the parent's snapshot, as the route passes it in `extra`.
        const continued = await service.enqueueRun(
          { ...fresh.input, prompt: 'Go on' },
          randomUUID(),
          { sessionId: 'fixture', worktree: '/tmp/fixture', skills: fresh.input.skills },
        );
        expect(continued.input.skills).toEqual(fresh.input.skills);

        await sql`UPDATE schedules SET enabled=false`;
        const scheduleId = randomUUID();
        await sql`INSERT INTO schedules(id,name,data,next_at) VALUES(${scheduleId},'fixture',${sql.json({ kind: 'once', launch: launch(pinned.id) })},${new Date(Date.now() - 1000)})`;
        await service.scheduleTick();
        const [scheduled] = await sql`SELECT input FROM runs WHERE schedule_id=${scheduleId}`;
        expect(scheduled.input.skills[0]).toMatchObject({ revision: 1 });
        await agents.archiveAgent(pinned.id);
        await agents.archiveAgent(latest.id);
      });
      it('refuses two launch skills with the same name', async () => {
        const renamed = await twoRevisions();
        const oldName = skillSlug();
        await service.saveSkill(body(oldName, 'Renamed back'), renamed.id, 2);
        // v1 still carries the original name; free it on the current row, then reuse it.
        const [{ content }] =
          await sql`SELECT content FROM skill_revisions WHERE skill_id=${renamed.id} AND revision=1`;
        const original = content.match(/name: (.*)/)[1];
        const clash = await service.saveSkill(body(original, 'Clash'));
        const agent = await agents.createAgent({
          name: 'Clashing',
          runtime: 'claude',
          skillIds: [renamed.id, clash.id],
          skillPins: { [renamed.id]: 1 },
        });
        await expect(
          service.enqueueRun({ projectId, prompt: 'Fixture', agentId: agent.id }),
        ).rejects.toThrow(`Two skills resolve to the name "${original}"`);
        await agents.archiveAgent(agent.id);
      });
    });
    it('creates scheduled runs from an agent', async () => {
      await sql`UPDATE schedules SET enabled=false`;
      const agent = await agents.createAgent({ name: 'Scheduled', runtime: 'codex' });
      const id = randomUUID();
      const launch = { projectId, prompt: 'Nightly', agentId: agent.id };
      await sql`INSERT INTO schedules(id,name,data,next_at) VALUES(${id},'fixture',${sql.json({ kind: 'once', launch })},${new Date(Date.now() - 1000)})`;
      await service.scheduleTick();
      const [run] = await sql`SELECT * FROM runs WHERE schedule_id=${id}`;
      expect(run).toMatchObject({ agent_id: agent.id, provider: 'codex' });
      expect(run.input.permissions.push).toBe('deny');
    });
    it('stores why a schedule was turned off and clears it on enable (#15)', async () => {
      await sql`UPDATE schedules SET enabled=false`;
      const agent = await agents.createAgent({ name: 'Gone soon', runtime: 'codex' });
      const done = randomUUID();
      const failing = randomUUID();
      const launch = { projectId, prompt: 'Nightly', agentId: agent.id };
      const due = new Date(Date.now() - 1000);
      await sql`INSERT INTO schedules(id,name,data,next_at) VALUES(${done},'fires',${sql.json({ kind: 'once', launch })},${due})`;
      await service.scheduleTick();
      expect(
        (await sql`SELECT enabled, disabled_reason FROM schedules WHERE id=${done}`)[0],
      ).toEqual({
        enabled: false,
        disabled_reason: null,
      });
      await agents.archiveAgent(agent.id);
      await sql`INSERT INTO schedules(id,name,data,next_at) VALUES(${failing},'fails',${sql.json({ kind: 'cron', cron: '0 3 * * *', timezone: 'UTC', launch })},${due})`;
      await service.scheduleTick();
      const [off] = await sql`SELECT enabled, disabled_reason FROM schedules WHERE id=${failing}`;
      expect(off.enabled).toBe(false);
      expect(off.disabled_reason).toMatch(/\w/);
      expect(off.disabled_reason).not.toBe('Its launch could not be resolved');
      await service.setScheduleEnabled(failing, true);
      expect(
        (await sql`SELECT enabled, disabled_reason FROM schedules WHERE id=${failing}`)[0],
      ).toEqual({
        enabled: true,
        disabled_reason: null,
      });
      await service.setScheduleEnabled(failing, false);
    });
    describe('always allow from an approval', () => {
      const asked = async (agentId: string | undefined, request: object) => {
        const run = await service.enqueueRun({
          projectId,
          prompt: 'Fixture',
          ...(agentId ? { agentId } : { provider: 'codex' }),
        });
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
      const bash = { toolName: 'Bash', input: { command: 'pnpm test' } };
      const permissionsOf = async (id: string) =>
        (await sql`SELECT permissions FROM agents WHERE id=${id}`)[0].permissions;
      const resolved = async (id: string) =>
        sql`SELECT data FROM events WHERE type='approval_resolved' AND data->>'approvalId'=${id}`;

      it('flips only asked categories, once, and reaches later runs only', async () => {
        const agent = await agents.createAgent({ name: 'Always', runtime: 'claude' });
        const { run, id } = await asked(agent.id, bash);
        await service.resolveApproval(id, 'allow', true);
        await service.resolveApproval(id, 'allow', true);
        expect((await permissionsOf(agent.id)).bash).toBe('allow');
        expect((await permissionsOf(agent.id)).write).toBe('allow');
        expect(
          await sql`SELECT 1 FROM commands WHERE run_id=${run.id} AND type='approval'`,
        ).toHaveLength(1);
        expect(await resolved(id)).toMatchObject([
          { data: { decision: 'allow', remembered: ['bash'], agentName: 'Always' } },
        ]);
        expect(
          (await sql`SELECT input FROM runs WHERE id=${run.id}`)[0].input.permissions.bash,
        ).toBe('ask');
        const later = await service.enqueueRun({ projectId, prompt: 'Fixture', agentId: agent.id });
        expect(later.input.permissions.bash).toBe('allow');
      });
      it('leaves a category that is denied alone', async () => {
        const agent = await agents.createAgent({
          name: 'Denied',
          runtime: 'claude',
          permissions: {
            read: 'allow',
            write: 'allow',
            bash: 'deny',
            push: 'ask',
            merge: 'ask',
            external: 'ask',
          },
        });
        const { id } = await asked(agent.id, bash);
        await service.resolveApproval(id, 'allow', true);
        expect((await permissionsOf(agent.id)).bash).toBe('deny');
        expect(await resolved(id)).toMatchObject([{ data: { remembered: [] } }]);
      });
      it('refuses without an agent, for push, for no category and for deny', async () => {
        const agent = await agents.createAgent({ name: 'Careful', runtime: 'claude' });
        const none = await asked(undefined, bash);
        await expect(service.resolveApproval(none.id, 'allow', true)).rejects.toThrow('no agent');
        const push = await asked(agent.id, {
          toolName: 'Bash',
          input: { command: 'git push origin feature' },
        });
        await expect(service.resolveApproval(push.id, 'allow', true)).rejects.toThrow('never');
        const unknown = await asked(agent.id, { toolName: 'Mystery' });
        await expect(service.resolveApproval(unknown.id, 'allow', true)).rejects.toThrow('never');
        const deny = await asked(agent.id, bash);
        await expect(service.resolveApproval(deny.id, 'deny', true)).rejects.toThrow('Only');
        for (const { id } of [none, push, unknown, deny])
          expect((await sql`SELECT decision FROM approvals WHERE id=${id}`)[0].decision).toBeNull();
        expect(await permissionsOf(agent.id)).toMatchObject({ bash: 'ask', push: 'deny' });
      });
      it('adds the command prefix to the agent allow list (#26)', async () => {
        const agent = await agents.createAgent({
          name: 'Rules',
          runtime: 'claude',
          commandRules: { allow: [], deny: ['curl:*'] },
        });
        const { run, id } = await asked(agent.id, bash);
        await service.resolveApproval(id, 'allow', false, true);
        await service.resolveApproval(id, 'allow', false, true);
        const [row] = await sql`SELECT command_rules, permissions FROM agents WHERE id=${agent.id}`;
        expect(row.command_rules).toEqual({ allow: ['pnpm:*'], deny: ['curl:*'] });
        expect(row.permissions.bash).toBe('ask');
        expect(
          await sql`SELECT 1 FROM commands WHERE run_id=${run.id} AND type='approval'`,
        ).toHaveLength(1);
        expect(await resolved(id)).toMatchObject([
          { data: { decision: 'allow', rule: 'pnpm:*', agentName: 'Rules' } },
        ]);
        const later = await service.enqueueRun({ projectId, prompt: 'Fixture', agentId: agent.id });
        expect(later.input.allowedTools).toEqual(['Bash(pnpm:*)']);
        expect(later.input.disallowedTools).toContain('Bash(curl:*)');
        // Risky or chained commands are never offered.
        for (const command of ['rm -rf dist', 'pnpm test && git push', 'sf org list']) {
          const risky = await asked(agent.id, { toolName: 'Bash', input: { command } });
          await expect(service.resolveApproval(risky.id, 'allow', false, true)).rejects.toThrow(
            'first word',
          );
        }
      });
      it('records one event for a plain decision', async () => {
        const { id } = await asked(undefined, bash);
        await service.resolveApproval(id, 'deny');
        await service.resolveApproval(id, 'deny');
        expect(await resolved(id)).toMatchObject([{ data: { decision: 'deny', remembered: [] } }]);
      });
    });
  });

  it('deletes a department only once no working agent or budget points at it', async () => {
    const { deleteDepartment } = await import('../apps/api/src/departments');
    const [dept] =
      await sql`INSERT INTO departments(name) VALUES(${'Gone ' + randomUUID()}) RETURNING id`;
    const working = await agents.createAgent({
      name: 'Dept ' + randomUUID().slice(0, 8),
      runtime: 'claude',
      departmentId: dept.id,
    });
    const retired = await agents.createAgent({
      name: 'Dept ' + randomUUID().slice(0, 8),
      runtime: 'claude',
      departmentId: dept.id,
    });
    await agents.archiveAgent(retired.id);
    await expect(deleteDepartment(dept.id)).rejects.toThrow('Move its 1 agent');
    await agents.archiveAgent(working.id);
    const [budget] =
      await sql`INSERT INTO budgets(scope,scope_id,period,limit_usd) VALUES('department',${dept.id},'month',5) RETURNING id`;
    await expect(deleteDepartment(dept.id)).rejects.toThrow('Delete the department budget');
    await sql`DELETE FROM budgets WHERE id=${budget.id}`;
    const other = randomUUID();
    await sql`INSERT INTO settings(key,value) VALUES('killSwitch',${sql.json({ all: false, agents: [], departments: [] })}) ON CONFLICT (key) DO NOTHING`;
    await sql`UPDATE settings SET value=${sql.json({ all: false, agents: [], departments: [dept.id, other] })} WHERE key='killSwitch'`;

    await expect(deleteDepartment(dept.id)).resolves.toEqual({ ok: true });
    expect(await sql`SELECT id FROM departments WHERE id=${dept.id}`).toHaveLength(0);
    const kept =
      await sql`SELECT department_id FROM agents WHERE id IN (${working.id},${retired.id})`;
    expect(kept.map((r: any) => r.department_id)).toEqual([null, null]);
    const [ks] = await sql`SELECT value FROM settings WHERE key='killSwitch'`;
    expect(ks.value.departments).toEqual([other]);
    await sql`UPDATE settings SET value=${sql.json({ all: false, agents: [], departments: [] })} WHERE key='killSwitch'`;
    await expect(deleteDepartment(dept.id)).rejects.toThrow('Department not found');
  });

  it('restores a retired agent unless a working agent took its name', async () => {
    const name = 'Back ' + randomUUID().slice(0, 6);
    const retired = await agents.createAgent({ name, runtime: 'claude' });
    await agents.archiveAgent(retired.id);
    const twin = await agents.createAgent({ name, runtime: 'claude' });
    await expect(agents.restoreAgent(retired.id)).rejects.toThrow(/Another agent is called/);
    await agents.archiveAgent(twin.id);
    expect((await agents.restoreAgent(retired.id)).archivedAt).toBeNull();
    await expect(agents.restoreAgent(randomUUID())).rejects.toThrow(/not found/);
  });
});
