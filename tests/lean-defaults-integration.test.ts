import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: uses the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Lean defaults at run start on PostgreSQL (#144)', () => {
  let sql: any, agents: any, launch: any, migrations: any, service: any;
  const unique = (prefix: string) => `${prefix}${randomUUID().slice(0, 6)}`;
  const resolve = (agentId: string) =>
    sql.begin((tx: any) => launch.resolveLaunch(tx, { agentId, skillIds: [] }));
  const skillSlugs = async (agentId: string) =>
    (await resolve(agentId)).carry.skills.map((s: any) => s.slug);
  let global: any;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    migrations = await import('../apps/api/src/migrate');
    await migrations.migrate();
    agents = await import('../apps/api/src/agents');
    launch = await import('../apps/api/src/launch-agent');
    service = await import('../apps/api/src/service');
    global = await service.saveSkill(`---\nname: ${unique('glob-')}\ndescription: G\n---\nBody`);
    await sql`UPDATE skills SET global=true WHERE id=${global.id}`;
  });
  afterAll(async () => {
    // Other suites count skills per run; a leftover global skill would join every one of them.
    await sql`UPDATE skills SET global=false WHERE id=${global.id}`;
    await sql`DELETE FROM settings WHERE key='agents'`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('installs a global skill in Claude and Codex runs unless the agent opts out', async () => {
    const own = await service.saveSkill(`---\nname: ${unique('own-')}\ndescription: O\n---\nB`);
    const a = await agents.createAgent({ name: unique('A'), runtime: 'claude' });
    const b = await agents.createAgent({
      name: unique('B'),
      runtime: 'codex',
      skillIds: [own.id],
    });
    expect(await skillSlugs(a.id)).toContain(global.slug);
    expect(await skillSlugs(b.id)).toEqual(expect.arrayContaining([global.slug, own.slug]));
    await agents.updateAgent(a.id, { disabledSkillIds: [global.id] });
    expect(await skillSlugs(a.id)).not.toContain(global.slug);
    expect(await skillSlugs(b.id)).toContain(global.slug);
    expect((await agents.getAgent(a.id)).disabledSkillIds).toEqual([global.id]);
    // Agentless launches get it too.
    const [project] = await sql`SELECT id FROM projects LIMIT 1`;
    if (project) {
      const free = await sql.begin((tx: any) =>
        launch.resolveLaunch(tx, {
          projectId: project.id,
          provider: 'claude',
          prompt: 'x',
          skillIds: [],
        }),
      );
      expect(free.carry.skills.map((s: any) => s.slug)).toContain(global.slug);
    }
    await expect(
      agents.createAgent({
        name: unique('X'),
        runtime: 'claude',
        disabledSkillIds: [randomUUID()],
      }),
    ).rejects.toThrow('Skill not found');
  });

  it('gives an agent with a browser its plugin, its proof text and another hash (#285)', async () => {
    const [plugin] = await sql`
      INSERT INTO host_plugins(name,marketplace,version,path,contents,heavy,installed,enabled)
      VALUES('playwright',${unique('list-')},'1','/p/playwright',${sql.json({})},true,true,true)
      RETURNING id`;
    try {
      const agent = await agents.createAgent({
        name: unique('Bw'),
        runtime: 'claude',
        instructions: 'Test it.',
      });
      const launched = (extra: object = {}) =>
        sql.begin((tx: any) =>
          launch.resolveLaunch(tx, { agentId: agent.id, skillIds: [], ...extra }),
        );
      const names = (carry: any) => carry.plugins.map((p: any) => p.name);
      const off = (await launched()).carry;
      expect(off.browser).toBeNull();
      expect(names(off)).not.toContain('playwright');

      await agents.updateAgent(agent.id, {
        browser: { mode: 'own', withoutAsking: true, proof: true },
        disabledPluginIds: [plugin.id],
      });
      expect((await agents.getAgent(agent.id)).browser.proof).toBe(true);
      const on = (await launched()).carry;
      expect(on.browser).toEqual({ withoutAsking: true });
      expect(names(on)).toContain('playwright');
      expect(on.instructions).toMatch(
        /^Test it\.\n\nBrowser files: .*\n\nProof: .*add_deliverable/,
      );
      expect(on.configHash).not.toBe(off.configHash);

      // Text from outside asks before each step; a run that only plans has no browser at all.
      const outside = (await launched({ outsideText: true, projectId: randomUUID() })).carry;
      expect(outside.browser).toEqual({ withoutAsking: false });
      const plan = (await launched({ planFirst: true })).carry;
      expect(plan.browser).toBeNull();
      expect(names(plan)).not.toContain('playwright');
      expect(plan.instructions).toBe('Test it.');
    } finally {
      await sql`DELETE FROM host_plugins WHERE id=${plugin.id}`;
    }
  });

  it('trims denied tools, sets tool search with MCP grants and hashes the config', async () => {
    const server = (
      await sql`INSERT INTO mcp_servers(name,command) VALUES(${unique('srv')},'node') RETURNING id`
    )[0];
    const agent = await agents.createAgent({
      name: unique('T'),
      runtime: 'claude',
      effort: 'low',
      permissions: {
        read: 'allow',
        write: 'allow',
        bash: 'deny',
        push: 'deny',
        merge: 'deny',
        external: 'deny',
      },
      extraDisabledTools: ['NotebookEdit'],
    });
    let { carry } = await resolve(agent.id);
    expect(carry.disallowedTools).toEqual(['Bash', 'NotebookEdit', 'WebFetch', 'WebSearch']);
    expect(carry.toolSearch).toBeNull();
    const first = carry.configHash;
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect((await resolve(agent.id)).carry.configHash).toBe(first);

    await agents.updateAgent(agent.id, { mcpGrants: [{ serverId: server.id, tools: null }] });
    ({ carry } = await resolve(agent.id));
    expect(carry.toolSearch).toBe('on');
    expect(carry.configHash).not.toBe(first);
    const granted = carry.configHash;
    await sql`INSERT INTO settings(key,value) VALUES('agents', ${sql.json({ toolSearch: 'off' })})
      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`;
    expect((await resolve(agent.id)).carry.toolSearch).toBe('off');

    await agents.updateAgent(agent.id, { instructions: 'Changed' });
    expect((await resolve(agent.id)).carry.configHash).not.toBe(granted);
    // A new revision of a skill the agent loads changes the hash.
    const before = (await resolve(agent.id)).carry.configHash;
    await service.saveSkill(`---\nname: ${global.slug}\ndescription: G\n---\nNew`, global.id, 1);
    expect((await resolve(agent.id)).carry.configHash).not.toBe(before);

    const codex = await agents.createAgent({ name: unique('C'), runtime: 'codex' });
    expect((await resolve(codex.id)).carry.disallowedTools).toEqual([]);
  });

  it('passes command rules to Claude runs and hashes them (#26)', async () => {
    const commandRules = { allow: ['pnpm test:*', 'git diff:*'], deny: ['sf:*'] };
    const agent = await agents.createAgent({ name: unique('R'), runtime: 'claude' });
    const plain = (await resolve(agent.id)).carry;
    expect(plain.allowedTools).toEqual([]);
    await agents.updateAgent(agent.id, { commandRules });
    const { carry } = await resolve(agent.id);
    expect(carry.allowedTools).toEqual(['Bash(git diff:*)', 'Bash(pnpm test:*)']);
    expect(carry.disallowedTools).toContain('Bash(sf:*)');
    expect(carry.configHash).not.toBe(plain.configHash);
    // Run commands blocked: Bash is gone and the rules are ignored.
    const blocked = await agents.createAgent({
      name: unique('B'),
      runtime: 'claude',
      commandRules,
      permissions: {
        read: 'allow',
        write: 'allow',
        bash: 'deny',
        push: 'deny',
        merge: 'deny',
        external: 'ask',
      },
    });
    const off = (await resolve(blocked.id)).carry;
    expect(off.allowedTools).toEqual([]);
    expect(off.disallowedTools).not.toContain('Bash(sf:*)');
    const codex = await agents.createAgent({ name: unique('X'), runtime: 'codex', commandRules });
    expect((await resolve(codex.id)).carry).toMatchObject({
      allowedTools: [],
      disallowedTools: [],
    });
    await expect(
      agents.createAgent({
        name: unique('Y'),
        runtime: 'claude',
        commandRules: { allow: ['Bash(ls)'], deny: [] },
      }),
    ).rejects.toThrow();
  });

  it('rolls 0029 back and forward on a populated database', async () => {
    const agent = await agents.createAgent({
      name: unique('M'),
      runtime: 'claude',
      disabledSkillIds: [global.id],
      extraDisabledTools: ['NotebookEdit'],
    });
    await migrations.rollback(28);
    expect((await sql`SELECT to_regclass('agent_disabled_skills') t`)[0].t).toBeNull();
    expect(await sql`SELECT id FROM agents WHERE id=${agent.id}`).toHaveLength(1);
    await migrations.migrate();
    const after = await agents.getAgent(agent.id);
    expect(after.disabledSkillIds).toEqual([]);
    expect(after.extraDisabledTools).toEqual([]);
    expect((await sql`SELECT global FROM skills WHERE id=${global.id}`)[0].global).toBe(false);
    await sql`UPDATE skills SET global=true WHERE id=${global.id}`;
  });
});
