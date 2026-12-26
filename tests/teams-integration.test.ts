import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Team files on PostgreSQL (#190)', () => {
  let sql: any, teams: any, agents: any, flows: any, service: any, projectId: string;
  const tag = randomUUID().slice(0, 5);
  const ids: Record<string, string> = {};
  const skillText = `---\nname: tidy-${tag}\ndescription: Tidies\n---\nKeep it tidy`;
  const counts = async () =>
    (
      await sql`SELECT (SELECT count(*)::int FROM agents) agents,
        (SELECT count(*)::int FROM skills) skills, (SELECT count(*)::int FROM workflows) workflows,
        (SELECT count(*)::int FROM departments) departments, (SELECT count(*)::int FROM runs) runs`
    )[0];
  const exported = async () =>
    teams.exportTeam({
      name: 'Web team',
      description: 'Two agents',
      agentIds: [ids.lead],
      workflowIds: [ids.flow],
    });
  const agentRow = async (id: string) => (await agents.getAgent(id)) as any;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    teams = await import('../apps/api/src/teams');
    agents = await import('../apps/api/src/agents');
    flows = await import('../apps/api/src/workflow-routes');
    service = await import('../apps/api/src/service');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'secret-project',${'/test/' + projectId})`;
    const [department] =
      await sql`INSERT INTO departments(name) VALUES(${'Web ' + tag}) RETURNING id`;
    const [server] =
      await sql`INSERT INTO mcp_servers(name,transport,url,source) VALUES(${'Docs ' + tag},'http','https://secret-host.example/mcp','manual') RETURNING id`;
    ids.server = server.id;
    ids.skill = (await service.saveSkill(skillText)).id;
    ids.lead = (await agents.createAgent({ name: `Lead ${tag}`, runtime: 'claude' })).id;
    ids.dev = (
      await agents.createAgent({
        name: `Dev ${tag}`,
        role: 'Developer',
        runtime: 'claude',
        departmentId: department.id,
        reportsTo: ids.lead,
        instructions: 'Write small changes',
        skillIds: [ids.skill],
        budgetMonthlyUsd: 765432,
        mcpGrants: [{ serverId: ids.server, tools: ['search'] }],
        permissions: {
          read: 'allow',
          write: 'allow',
          bash: 'allow',
          push: 'allow',
          merge: 'deny',
          external: 'ask',
        },
        commandRules: { allow: ['npm test:*'], deny: [] },
      })
    ).id;
    const go = (step: string) => ({ on_complete: { step } });
    const [source] =
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'S ' + tag},'fake','infinity') RETURNING id`;
    ids.flow = (
      await flows.createWorkflow({
        name: `Ship ${tag}`,
        projectId,
        enabled: true,
        trigger: { status: 'review', sourceId: source.id },
        steps: [
          {
            name: 'Build',
            targetKind: 'agent',
            target: ids.dev,
            promptTemplate: 'Build it',
            transition: go('Look'),
            canvas: { x: 10, y: 20 },
          },
          {
            name: 'Look',
            targetKind: 'parallel',
            target: 'parallel',
            promptTemplate: '',
            transition: { on_complete: { end: true } },
            branches: [
              { name: 'One', targetKind: 'agent', target: ids.dev, promptTemplate: 'Read' },
              { name: 'Two', targetKind: 'role', target: 'Developer', promptTemplate: 'Read too' },
            ],
          },
        ],
      })
    ).id;
  });
  afterAll(async () => {
    if (sql) await sql`UPDATE workflows SET enabled=false WHERE project_id=${projectId}`;
    // Parallel steps block the 0077 down file in later migration round trips, and imported
    // copies have a prefix or a number around the name.
    if (sql)
      await sql`DELETE FROM workflow_steps WHERE target_kind='parallel'
        AND workflow_id IN (SELECT id FROM workflows WHERE name LIKE ${`%Ship ${tag}%`})`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('exports the team with what it needs and nothing of this install', async () => {
    const before = await counts();
    const made = await exported();
    expect(await counts()).toEqual(before);
    expect(made).toMatchObject({
      added: [`Dev ${tag}`],
      skills: [`tidy-${tag}`],
      workflows: [`Ship ${tag}`],
      findings: [],
    });
    expect(made.content).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
    for (const word of ['secret-project', 'secret-host', '/test/', '765432', 'udget', 'onnection'])
      expect(made.content).not.toContain(word);
  });

  it('makes the same team on an install without it', async () => {
    const { content } = await exported();
    const before = await counts();
    // An empty install: everything of the source team is out of the way.
    await sql`UPDATE agents SET name='old ' || name, archived_at=now() WHERE id IN ${sql([ids.lead, ids.dev])}`;
    await sql`UPDATE workflows SET name='old ' || name WHERE id=${ids.flow}`;
    await sql`UPDATE skills SET slug='old-' || slug WHERE id=${ids.skill}`;
    try {
      const made = await teams.importTeam({ content, projectId });
      const byName = Object.fromEntries(made.agents.map((a: any) => [a.name, a.id]));
      const dev = await agentRow(byName[`Dev ${tag}`]);
      expect(dev).toMatchObject({
        role: 'Developer',
        instructions: 'Write small changes',
        reportsTo: byName[`Lead ${tag}`],
        budgetMonthlyUsd: null,
        mcpGrants: [],
        commandRules: { allow: [], deny: [] },
      });
      expect(dev.permissions).toMatchObject({ bash: 'ask', push: 'deny' });
      const [skill] = await sql`SELECT * FROM skills WHERE id=${dev.skillIds[0]}`;
      expect(skill).toMatchObject({ content: skillText, global: false, source: 'team:Web team' });
      const [w] = await sql`SELECT * FROM workflows WHERE name=${`Ship ${tag}`}`;
      expect(w).toMatchObject({ enabled: false, trigger: { status: 'review' } });
      const flow = await flows.getWorkflow(w.id);
      expect(flow.steps[0]).toMatchObject({
        target: dev.id,
        promptTemplate: 'Build it',
        canvas: { x: 10, y: 20 },
      });
      expect(flow.steps[1].branches.map((b: any) => b.target)).toEqual([dev.id, 'Developer']);
      const after = await counts();
      expect(after.runs).toBe(before.runs);
      expect(after.agents).toBe(before.agents + 2);
    } finally {
      await sql`UPDATE agents SET archived_at=now() WHERE name IN ${sql([`Dev ${tag}`, `Lead ${tag}`])}`;
      await sql`UPDATE agents SET name=substr(name,5), archived_at=NULL WHERE id IN ${sql([ids.lead, ids.dev])}`;
      await sql`UPDATE workflows SET name='new ' || name WHERE name=${`Ship ${tag}`}`;
      await sql`UPDATE workflows SET name=substr(name,5) WHERE id=${ids.flow}`;
      await sql`UPDATE skills SET slug='new-' || slug WHERE slug=${`tidy-${tag}`}`;
      await sql`UPDATE skills SET slug=substr(slug,5) WHERE id=${ids.skill}`;
    }
  });

  it('renames next to the existing team and changes none of it', async () => {
    const { content } = await exported();
    const before = [await agentRow(ids.dev), await flows.getWorkflow(ids.flow)];
    const plan = await teams.previewTeam({ content });
    const dev = plan.agents.find((x: any) => x.agent.name === `Dev ${tag}`);
    expect(dev).toMatchObject({ newName: `Dev ${tag} 2`, wider: true });
    const made = await teams.importTeam({
      content,
      projectId,
      ownPermissions: [`Dev ${tag}`],
      grants: [{ agent: `Dev ${tag}`, kind: 'mcp', name: `Docs ${tag}` }],
    });
    expect(made.workflows).toEqual([`Ship ${tag} 2`]);
    const copy = await agentRow(made.agents.find((a: any) => a.name === `Dev ${tag} 2`).id);
    expect(copy.permissions).toEqual(before[0].permissions);
    expect(copy.commandRules.allow).toEqual(['npm test:*']);
    expect(copy.mcpGrants).toEqual([{ serverId: ids.server, tools: ['search'] }]);
    expect(copy.skillIds).toEqual([ids.skill]);
    expect([await agentRow(ids.dev), await flows.getWorkflow(ids.flow)]).toEqual(before);
  });

  it('previews without writing and leaves nothing behind when the import fails', async () => {
    const { content } = await exported();
    const fresh = content.replaceAll(tag, 'zz' + tag.slice(2));
    const before = await counts();
    await teams.previewTeam({ content: fresh });
    await expect(teams.importTeam({ content: fresh })).rejects.toThrow('Choose a project');
    await expect(teams.importTeam({ content: fresh, projectId: randomUUID() })).rejects.toThrow(
      'Project not found',
    );
    expect(await counts()).toEqual(before);
  });

  it('refuses to export a retired agent', async () => {
    const gone = await agents.createAgent({ name: `Gone ${tag}`, runtime: 'claude' });
    await agents.archiveAgent(gone.id);
    await expect(teams.exportTeam({ name: 'x', agentIds: [gone.id] })).rejects.toThrow('retired');
  });
});
