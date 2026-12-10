import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  agentSchema,
  doctorFixPatch,
  doctorSettingsSchema,
  findingTarget,
  fixBefore,
  isFinding,
  parseAgentUpdate,
  undoPatch,
  type DoctorFinding,
} from '../packages/shared/src/index';
import { fixDiff } from '../apps/web/components/settings/doctor';
import { describeEvent } from '../apps/web/components/shell/lib/activity';

const server = randomUUID();
const other = randomUUID();
const skill = randomUUID();
const agent = agentSchema.parse({
  name: 'Dev',
  runtime: 'claude',
  model: 'opus',
  effort: 'max',
  subagents: [
    { slug: 'reader', description: 'Reads', instructions: 'Read only', tools: ['Read'] },
    { slug: 'writer', description: 'Writes', model: 'sonnet' },
  ],
  mcpGrants: [
    { serverId: server, tools: null },
    { serverId: other, tools: ['a'] },
  ],
  skillIds: [skill],
  skillPins: { [skill]: 3 },
});
const finding = (over: Partial<DoctorFinding>): DoctorFinding => ({
  ruleId: 'r',
  severity: 'info',
  agentId: 'a1',
  agentName: 'Dev',
  title: 't',
  evidence: {},
  fix: { kind: 'manual', steps: [] },
  ...over,
});

describe('doctor fixes (#145c)', () => {
  it('builds each fix as a valid agent update and undoes it', () => {
    const cases = [
      [{ kind: 'patch', patch: { effort: 'high' } }, undefined, { effort: 'high' }],
      [{ kind: 'subagent-model', slug: 'reader', model: 'haiku' }, undefined, null],
      [{ kind: 'remove-mcp-grant', server: 'big' }, server, { mcpGrants: [agent.mcpGrants[1]] }],
      [{ kind: 'unassign-skill', slug: 'x' }, skill, { skillIds: [] }],
    ] as const;
    for (const [fix, id, expected] of cases) {
      const patch = doctorFixPatch(fix, agent, id);
      if (expected) expect(patch).toEqual(expected);
      const fixed = parseAgentUpdate(agent, patch);
      const restored = parseAgentUpdate(fixed, undoPatch(fixBefore(patch, agent), fixed));
      expect(restored).toEqual(agent);
    }
    const sub = doctorFixPatch(
      { kind: 'subagent-model', slug: 'reader', model: 'haiku' },
      agent,
    ).subagents!;
    expect(sub.map((s) => s.model)).toEqual(['haiku', 'sonnet']);
    // Instructions stay on the subagent and out of the stored before values.
    expect(sub[0].instructions).toBe('Read only');
    expect(JSON.stringify(fixBefore({ subagents: sub }, agent))).not.toContain('Read only');
  });

  it('refuses manual fixes, fixes that change nothing, and invalid values', () => {
    expect(() => doctorFixPatch({ kind: 'manual', steps: [] }, agent)).toThrow(/no automatic/);
    expect(() => doctorFixPatch({ kind: 'remove-mcp-grant', server: 'x' }, agent)).toThrow(
      /no longer has MCP server x/,
    );
    expect(() => doctorFixPatch({ kind: 'unassign-skill', slug: 'y' }, agent, other)).toThrow();
    expect(() =>
      doctorFixPatch({ kind: 'subagent-model', slug: 'gone', model: 'haiku' }, agent),
    ).toThrow();
    expect(() => parseAgentUpdate(agent, { effort: 'ultra' })).toThrow(/not available/);
  });

  it('tells findings apart by target and keeps dismissals in settings', () => {
    const a = finding({ ruleId: 'unused-skill', evidence: { skill: 'one', runs: 10 } });
    expect(findingTarget(a)).toBe('one');
    expect(findingTarget(finding({ evidence: { effort: 'max' } }))).toBeUndefined();
    expect(isFinding({ ruleId: 'unused-skill', agentId: 'a1', target: 'one' }, a)).toBe(true);
    expect(isFinding({ ruleId: 'unused-skill', agentId: 'a1', target: 'two' }, a)).toBe(false);
    expect(isFinding({ ruleId: 'unused-skill', agentId: 'a1' }, a)).toBe(false);
    const settings = doctorSettingsSchema.parse({ thresholds: { mcpTools: 10 } });
    expect(settings.dismissed).toEqual([]);
    expect(settings.thresholds.mcpTools).toBe(10);
  });

  it('shows the before and after values of a fix', () => {
    expect(
      fixDiff(
        finding({ evidence: { effort: 'max' }, fix: { kind: 'patch', patch: { effort: 'high' } } }),
      ),
    ).toEqual([{ field: 'Effort', before: 'max', after: 'high' }]);
    expect(
      fixDiff(
        finding({
          evidence: { subagent: 'r', model: 'opus' },
          fix: { kind: 'subagent-model', slug: 'r', model: 'haiku' },
        }),
      ),
    ).toEqual([{ field: 'Subagent r model', before: 'inherits opus', after: 'haiku' }]);
    expect(fixDiff(finding({}))).toBeNull();
  });

  it('describes fix and undo events in Activity', () => {
    const event = (action: string) => ({
      id: 'e',
      runId: null,
      type: 'doctor',
      at: '2026-12-04T00:00:00.000Z',
      data: { action, agentName: 'Dev', title: 'Effort is max' },
    });
    expect(describeEvent(event('fix'), [])?.text).toBe('Doctor fixed Dev: Effort is max');
    expect(describeEvent(event('undo'), [])?.text).toBe('Undid doctor fix for Dev: Effort is max');
  });
});
