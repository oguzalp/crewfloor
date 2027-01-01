import { describe, expect, it } from 'vitest';
import {
  importTeamSchema,
  parseSkill,
  plannedAgent,
  planTeam,
  readTeamFile,
  renameSkill,
  runtimeDefaults,
  skillNeedsChoice,
  skillRunsCommands,
  TEAM_FILE_MAX,
  teamFindings,
  type TeamContext,
} from '../packages/shared/src/index';
import { nameOutcome, noChoices, skillOutcome } from '../apps/web/components/teams/import-choices';

const skill = (name: string, more = '', body = 'Do it') =>
  `---\nname: ${name}\ndescription: Helps\n${more}---\n${body}`;
const all = {
  read: 'allow',
  write: 'allow',
  bash: 'allow',
  push: 'allow',
  merge: 'allow',
  external: 'deny',
};
const team = (more: object = {}) => ({
  format: 'crewfloor-team',
  version: 1,
  name: 'Web team',
  agents: [
    { name: 'Lead', runtime: 'claude', instructions: 'Lead them' },
    {
      name: 'Dev',
      runtime: 'claude',
      reportsTo: 'Lead',
      skills: ['tidy'],
      permissions: all,
      commandRules: { allow: ['rm:*'], deny: ['curl:*'] },
      mcpServers: [{ name: 'Slack', tools: ['post'] }],
      plugins: ['lint@tools'],
    },
  ],
  skills: [{ name: 'tidy', content: skill('tidy') }],
  workflows: [
    {
      name: 'Ship',
      steps: [
        {
          name: 'Build',
          targetKind: 'agent',
          target: 'Dev',
          promptTemplate: 'Build it',
          transition: { on_complete: { end: true } },
        },
      ],
    },
  ],
  ...more,
});
const read = (value: object) => readTeamFile(JSON.stringify(value));
const here = (more: Partial<TeamContext> = {}): TeamContext => ({
  agents: [],
  workflows: [],
  skills: [],
  connections: [],
  mcpServers: [],
  plugins: [],
  ...more,
});
const nobody = { department: null, manager: null, connection: null, skills: [] };

describe('reading a team file (#190)', () => {
  it('refuses what is not a team file with a clear message', () => {
    expect(() => readTeamFile('{')).toThrow('damaged');
    expect(() => readTeamFile('[]')).toThrow('not a Crewfloor team file');
    expect(() => read({ ...team(), version: 2 })).toThrow('newer Crewfloor');
    expect(() => readTeamFile(' '.repeat(TEAM_FILE_MAX + 1))).toThrow('larger than 1 MB');
    expect(() => read(team({ hooks: [] }))).toThrow(/hooks/);
  });

  it('refuses names that lead nowhere, cycles, repeats and a CEO', () => {
    const [lead, dev] = team().agents;
    const agents =
      (...list: object[]) =>
      () =>
        read(team({ agents: list, workflows: [] }));
    expect(agents(lead!, { ...dev, reportsTo: 'Ghost' })).toThrow('manager \\"Ghost\\"');
    expect(agents({ ...lead, reportsTo: 'Dev' }, dev!)).toThrow('cycle');
    expect(agents(lead!, { ...lead, name: 'LEAD' })).toThrow('there twice');
    expect(agents({ ...lead, role: 'CEO' })).toThrow('CEO');
    expect(agents(lead!, { ...dev, skills: ['nope'] })).toThrow('skill \\"nope\\"');
    expect(() => read(team({ agents: [lead] }))).toThrow('agent \\"Dev\\"');
    expect(() => read(team({ skills: [{ name: 'tidy', content: skill('other') }] }))).toThrow(
      'differs',
    );
  });

  it('checks workflow steps by the full contract', () => {
    const [ship] = team().workflows;
    const step = { ...ship!.steps[0], transition: { on_complete: { step: 'Gone' } } };
    expect(() => read(team({ workflows: [{ ...ship, steps: [step] }] }))).toThrow(
      'Unknown step \\"Gone\\"',
    );
  });

  it('marks keys and home folders by place, never by their text', () => {
    const secret = 'sk-ant-abcdefghijklmnop';
    const [lead] = team().agents;
    const file = read(
      team({
        agents: [{ ...lead, instructions: `Hi\nUse ${secret}\nin /Users/ada/work` }],
        skills: [],
        workflows: [],
      }),
    );
    const found = teamFindings(file);
    expect(found).toEqual([
      { where: 'agents › Lead › instructions', line: 2, kind: 'key' },
      { where: 'agents › Lead › instructions', line: 3, kind: 'folder' },
    ]);
    expect(teamFindings(read(team()))).toEqual([]);
  });
});

describe('planning an import (#190)', () => {
  it('gives an agent no more than the defaults here, and the stricter file wins', () => {
    const dev = planTeam(read(team()), here()).agents[1]!;
    // The defaults ask for commands and block pushing; the file blocks external calls.
    expect(dev.permissions).toEqual({
      ...runtimeDefaults.claude.permissions,
      external: 'deny',
    });
    expect(dev.commandRules).toEqual({ allow: [], deny: ['curl:*'] });
    expect(dev.wider).toBe(true);
    expect(planTeam(read(team()), here()).agents[0]!.wider).toBe(false);
  });

  it('brings a browser that asks, unless outside tools are free here (#285)', () => {
    const file = team();
    const browser = { mode: 'own', withoutAsking: true, proof: true };
    const agents = [{ ...file.agents[0], browser }, ...file.agents.slice(1)];
    const [lead] = planTeam(read(team({ agents })), here()).agents;
    expect(lead!.browser).toEqual({ ...browser, withoutAsking: false });
    expect(lead!.own.browser).toEqual(browser);
    expect(lead!.wider).toBe(true);
  });

  it('takes the file’s permissions when ticked, and keeps the never rules of this install', () => {
    const ctx = here({ commandRuleDefaults: { allow: ['ls:*'], deny: ['sudo:*'] } });
    const dev = planTeam(read(team()), ctx).agents[1]!;
    const made = plannedAgent(dev, { ownPermissions: ['Dev'], grants: [] }, nobody);
    expect(made.permissions).toEqual(all);
    expect(made.commandRules).toEqual({ allow: ['rm:*'], deny: ['sudo:*', 'curl:*'] });
    const plain = plannedAgent(dev, { ownPermissions: ['Lead'], grants: [] }, nobody);
    expect(plain.commandRules.allow).toEqual([]);
    expect(plain.permissions.push).toBe('deny');
  });

  it('grants an MCP server or plugin only when it was ticked for that agent', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const ctx = here({
      mcpServers: [{ id, name: 'Slack' }],
      plugins: [{ id, name: 'lint', marketplace: 'tools' }],
    });
    const dev = planTeam(read(team()), ctx).agents[1]!;
    const none = plannedAgent(dev, noChoices, nobody);
    expect([none.mcpGrants, none.pluginIds]).toEqual([[], []]);
    const grants = [
      { agent: 'Dev', kind: 'mcp' as const, name: 'Slack' },
      { agent: 'Lead', kind: 'plugin' as const, name: 'lint@tools' },
    ];
    const some = plannedAgent(dev, { ownPermissions: [], grants }, nobody);
    expect(some.mcpGrants).toEqual([{ serverId: id, tools: ['post'] }]);
    expect(some.pluginIds).toEqual([]);
  });

  it('names what is missing and falls back from a model and effort it does not have', () => {
    const [lead] = team().agents;
    const agents = [{ ...lead, runtime: 'openrouter', model: '', effort: 'max' }];
    const [item] = planTeam(read(team({ agents, workflows: [] })), here()).agents;
    expect(item).toMatchObject({ model: 'openrouter/auto', effort: null, fallback: true });
    expect(planTeam(read(team()), here()).agents[1]!.missing).toEqual([
      'a connection for claude',
      'the MCP server Slack',
      'the plugin lint@tools',
    ]);
  });

  it('renames what is taken and reuses the same skill', () => {
    const plan = planTeam(
      read(team()),
      here({
        agents: ['dev', 'Dev 2'],
        workflows: ['Ship'],
        skills: [{ id: 'x', slug: 'tidy', content: skill('tidy') }],
      }),
    );
    expect(plan.agents.map((x) => x.newName)).toEqual(['Lead', 'Dev 3']);
    expect(plan.workflows[0]!.newName).toBe('Ship 2');
    expect(plan.skills[0]).toMatchObject({ state: 'same', mineId: 'x' });
    expect(nameOutcome('Ship', 'Ship 2')).toBe('Renamed to Ship 2');
  });

  it('keeps your skill when the text differs, or imports a copy', () => {
    const skills = [
      { id: 'x', slug: 'tidy', content: skill('tidy', '', 'Mine') },
      { id: 'y', slug: 'tidy-2', content: skill('tidy-2') },
    ];
    const [item] = planTeam(read(team()), here({ skills })).skills;
    expect(item).toMatchObject({ state: 'different', newName: 'tidy-3' });
    expect(skillOutcome(item!, noChoices)).toContain('Uses yours');
    expect(skillOutcome(item!, { ...noChoices, skills: ['tidy'] })).toBe('Renamed to tidy-3');
    const copy = renameSkill(item!.content, 'tidy-3');
    expect(parseSkill(copy).slug).toBe('tidy-3');
    expect(copy).toBe(skill('tidy-3'));
  });

  it('leaves out a skill that can run commands until it is ticked', () => {
    const risky = [
      skill('tidy', 'allowed-tools: Bash(*)\n'),
      skill('tidy', 'hooks:\n  Stop: []\n'),
      skill('tidy', '', 'See !`whoami`'),
    ];
    for (const content of risky) {
      const file = read(team({ skills: [{ name: 'tidy', content }] }));
      const [item] = planTeam(file, here()).skills;
      expect(skillNeedsChoice(item!)).toBe(true);
      expect(skillOutcome(item!, noChoices)).toBe('Left out');
    }
    expect(skillRunsCommands(skill('tidy', '', 'Mention hooks: here'))).toBe(false);
  });

  it('lets an import carry no unknown choice', () => {
    expect(importTeamSchema.safeParse({ content: '{}', enabled: true }).success).toBe(false);
  });
});
