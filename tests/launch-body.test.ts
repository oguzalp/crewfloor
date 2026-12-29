import { describe, it, expect } from 'vitest';
import { launchFromForm } from '../apps/web/components/runs/launch-body';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.append(k, v);
  return data;
};

describe('launchFromForm', () => {
  const base = { projectId: 'p1', provider: 'codex', prompt: 'Fix it', model: '' };
  it('sends the provider for a custom agent', () => {
    expect(launchFromForm(form(base))).toEqual({
      projectId: 'p1',
      provider: 'codex',
      model: '',
      prompt: 'Fix it',
      baseRef: 'HEAD',
      skillIds: [],
    });
  });
  it('sends agentId and omits provider when an agent is chosen', () => {
    const body = launchFromForm(form({ ...base, agentId: 'a1', model: 'opus' }));
    expect(body).toMatchObject({ agentId: 'a1', model: 'opus' });
    expect(body).not.toHaveProperty('provider');
    expect(body).not.toHaveProperty('planFirst');
  });
  it('refuses a launch while no project is chosen', () => {
    expect(() => launchFromForm(form({ ...base, projectId: '' }))).toThrow('Choose a project');
  });
  it('asks for a plan first only when it is ticked (#188)', () => {
    expect(launchFromForm(form({ ...base, agentId: 'a1', planFirst: 'on' }))).toMatchObject({
      planFirst: true,
    });
  });
});
