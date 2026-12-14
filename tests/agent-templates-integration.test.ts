import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like agents-integration.test.ts: uses the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
describe.skipIf(!enabled)('Agent templates and hiring on PostgreSQL', () => {
  let sql: any, agents: any, templates: any, service: any;
  const tag = () => randomUUID().slice(0, 6);
  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    agents = await import('../apps/api/src/agents');
    templates = await import('../apps/api/src/agent-templates');
    service = await import('../apps/api/src/service');
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });
  const departmentCount = async (name: string) =>
    (await sql`SELECT count(*)::int n FROM departments WHERE name=${name}`)[0].n;

  it('hires a pack: creates its department and every agent in it', async () => {
    const department = 'Pack ' + tag();
    const names = ['Dev ' + tag(), 'QA ' + tag()];
    const hired = await templates.hireAgents({
      department,
      agents: names.map((name) => ({ name, runtime: 'claude' })),
    });
    expect(hired.map((a: any) => a.name)).toEqual(names);
    const [row] = await sql`SELECT id FROM departments WHERE name=${department}`;
    expect(new Set(hired.map((a: any) => a.departmentId))).toEqual(new Set([row.id]));
    // A second hire joins the existing department instead of failing on its unique name.
    const again = await templates.hireAgents({
      department,
      agents: [{ name: 'Ed ' + tag(), runtime: 'codex' }],
    });
    expect(again[0].departmentId).toBe(row.id);
    expect(await departmentCount(department)).toBe(1);
  });

  it('creates nothing, not even the department, when one agent fails', async () => {
    const department = 'Pack ' + tag();
    const taken = 'Taken ' + tag();
    await agents.createAgent({ name: taken, runtime: 'claude' });
    const first = 'First ' + tag();
    await expect(
      templates.hireAgents({
        department,
        agents: [
          { name: first, runtime: 'claude' },
          { name: taken.toLowerCase(), runtime: 'claude' },
        ],
      }),
    ).rejects.toThrow(`Another agent is already called ${taken.toLowerCase()}`);
    expect(await departmentCount(department)).toBe(0);
    expect((await sql`SELECT count(*)::int n FROM agents WHERE name=${first}`)[0].n).toBe(0);
    await expect(
      templates.hireAgents({
        department,
        agents: [{ name: 'X', runtime: 'claude', model: 'no pe' }],
      }),
    ).rejects.toThrow('not available for claude');
    expect(await departmentCount(department)).toBe(0);
  });

  it('re-creates a saved template with identical settings except the name', async () => {
    const skill = await service.saveSkill(`---\nname: tpl-${tag()}\ndescription: F\n---\nBody`);
    const [server] =
      await sql`INSERT INTO mcp_servers(name,command) VALUES(${'tpl-' + tag()},'npx') RETURNING id`;
    const [department] =
      await sql`INSERT INTO departments(name) VALUES(${'Tpl ' + tag()}) RETURNING id`;
    const [connection] =
      await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'Key ' + tag()},'anthropic_key','ANTHROPIC_API_KEY') RETURNING id`;
    const lead = await agents.createAgent({ name: 'Lead ' + tag(), runtime: 'claude' });
    const source = await agents.createAgent({
      name: 'Src ' + tag(),
      role: 'Reviewer',
      runtime: 'claude',
      model: 'opus',
      effort: 'high',
      departmentId: department.id,
      reportsTo: lead.id,
      connectionId: connection.id,
      instructions: 'Review carefully',
      permissions: {
        read: 'allow',
        write: 'deny',
        bash: 'ask',
        push: 'deny',
        merge: 'deny',
        external: 'ask',
      },
      budgetMonthlyUsd: 12,
      runCapUsd: 3,
      budgetWarnPct: 60,
      voice: 'calm',
      avatarColor: 'amber',
      subagents: [{ slug: 'explorer', description: 'Reads code', model: 'haiku', tools: ['Read'] }],
      skillIds: [skill.id],
      skillPins: { [skill.id]: 1 },
      mcpGrants: [{ serverId: server.id, tools: ['create_pr'] }],
    });
    const name = 'Template ' + tag();
    const saved = await templates.saveTemplate({ agentId: source.id, name, description: 'Mine' });
    expect(saved).toMatchObject({ name, description: 'Mine' });
    expect(saved.data).not.toHaveProperty('name');
    expect(saved.data).not.toHaveProperty('id');
    const [copy] = await templates.hireAgents({
      agents: [{ ...saved.data, name: 'Copy ' + tag() }],
    });
    const settings = ({ id: _i, name: _n, createdAt: _c, updatedAt: _u, ...rest }: any) => rest;
    expect(settings(copy)).toEqual(settings(source));
    await expect(templates.saveTemplate({ agentId: source.id, name })).rejects.toMatchObject({
      cause: { code: '23505' },
    });
    await expect(
      templates.saveTemplate({ agentId: randomUUID(), name: 'Gone' }),
    ).rejects.toBeInstanceOf(agents.NotFoundError);
  });
});
