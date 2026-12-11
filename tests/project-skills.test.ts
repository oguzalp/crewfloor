import { describe, it, expect } from 'vitest';
import { projectSkills } from '../apps/web/components/agents/project-skills';

describe('projectSkills (#25)', () => {
  it('names each live project with the skills it ships', () => {
    const settings = {
      projectFiles: {
        skills: [
          { projectId: 'a', slugs: ['review-pr', 'start-work-item'] },
          { projectId: 'b', slugs: ['x'] },
          { projectId: 'gone', slugs: ['y'] },
        ],
      },
    };
    const projects = [
      { id: 'a', name: 'sf-ai-impact' },
      { id: 'b', name: 'old', archivedAt: '2026-12-01' },
    ];
    expect(projectSkills(settings, projects)).toEqual([
      { project: 'sf-ai-impact', slugs: ['review-pr', 'start-work-item'] },
    ]);
    expect(projectSkills({}, projects)).toEqual([]);
  });
});
