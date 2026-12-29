import { describe, expect, it } from 'vitest';
import type { HostPluginRow } from '../apps/web/components/skills/plugin-format';
import {
  matchingPlugins,
  matchingSkills,
  skillSource,
} from '../apps/web/components/skills/skill-search';

const skills = [
  { slug: 'pdf', description: 'Read and fill PDF files', content: 'secretword' },
  { slug: 'release-notes', description: 'How we write them' },
];
const plugin = (name: string, contents: object) =>
  ({
    name,
    marketplace: 'official',
    contents: { skills: [], agents: [], commands: [], hooks: [], mcpServers: [], ...contents },
  }) as unknown as HostPluginRow;

describe('Skills & Plugins search', () => {
  it('finds skills by name or description in any letter case', () => {
    expect(matchingSkills(skills, 'FILL')).toEqual([skills[0]]);
    expect(matchingSkills(skills, ' Release ')).toEqual([skills[1]]);
    expect(matchingSkills(skills, '')).toEqual(skills);
  });
  it('does not look inside the Markdown', () => {
    expect(matchingSkills(skills, 'secretword')).toEqual([]);
  });
  it('finds plugins by name and by what they bring', () => {
    const a = plugin('alpha', { skills: [{ name: 'draft', description: 'Drafts a mail' }] });
    const b = plugin('beta', { mcpServers: ['Playwright'] });
    expect(matchingPlugins([a, b], 'mail')).toEqual([a]);
    expect(matchingPlugins([a, b], 'playwright')).toEqual([b]);
    expect(matchingPlugins([a, b], 'official')).toEqual([a, b]);
  });
  it('shortens the place a skill was found', () => {
    expect(skillSource('/Users/me/.agents/skills/pdf/SKILL.md')).toBe('~/.agents/skills');
    expect(skillSource('/home/me/.claude/skills/pdf/SKILL.md')).toBe('~/.claude/skills');
    expect(skillSource('/opt/skills/pdf/SKILL.md')).toBe('/opt/skills');
  });
});
