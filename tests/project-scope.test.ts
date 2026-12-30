import { describe, expect, it } from 'vitest';
import {
  goalProjectOfTask,
  headerProject,
  inProject,
  projectAgents,
  projectChoice,
  stepAgents,
  tasksInProject,
} from '../apps/web/components/shell/lib/project-scope';

const projects = [{ id: 'a' }, { id: 'b' }];
const goals = [
  { id: 'ga', projectId: 'a' },
  { id: 'gb', projectId: 'b' },
  { id: 'g0', projectId: null },
];
const tasks = [
  { id: 'ta', goalId: 'ga' },
  { id: 'tb', goalId: 'gb' },
  { id: 't0', goalId: 'g0' },
  { id: 'loose', goalId: null },
];
const ids = (rows: Record<string, any>[]) => rows.map((r) => r.id);

describe('project scope', () => {
  it("uses the top bar's project and does not ask", () => {
    expect(projectChoice(projects, 'b', 'a')).toEqual({ id: 'b', known: true });
  });
  it("lets a goal's own project win over the top bar", () => {
    expect(projectChoice(projects, 'b', '', 'a')).toEqual({ id: 'a', known: true });
  });
  it('asks with "All projects", starting empty when there are several', () => {
    expect(projectChoice(projects, null, '')).toEqual({ id: '', known: false });
    expect(projectChoice(projects, null, 'a')).toEqual({ id: 'a', known: false });
    expect(projectChoice([{ id: 'a' }], null, '')).toEqual({ id: 'a', known: false });
  });
  it('does not use a selected project that is archived or gone', () => {
    expect(headerProject(projects, 'gone')).toBeNull();
    expect(projectChoice(projects, 'gone', '')).toEqual({ id: '', known: false });
  });
  it('keeps rows of the project and rows without one', () => {
    expect([null, 'a', 'b'].map((own) => inProject('a', own))).toEqual([true, true, false]);
    expect(inProject(null, 'b')).toBe(true);
  });
  it("hides other projects' goals and their tasks only", () => {
    const shown = tasksInProject({ goals, tasks }, 'a');
    expect(ids(shown.goals)).toEqual(['ga', 'g0']);
    expect(ids(shown.tasks)).toEqual(['ta', 't0', 'loose']);
    expect(ids(tasksInProject({ goals, tasks }, null).tasks)).toEqual(ids(tasks));
  });
  it("finds the active project of a task's goal", () => {
    const data = { goals, tasks, projects };
    expect(goalProjectOfTask(data, 'tb')).toBe('b');
    expect(goalProjectOfTask(data, 'loose')).toBeNull();
    expect(goalProjectOfTask({ ...data, projects: [{ id: 'a' }] }, 'tb')).toBeNull();
  });
});

describe('projectAgents', () => {
  const agents = [
    { id: 'all', projectIds: [] },
    { id: 'p1', projectIds: ['p1'] },
    { id: 'old', projectIds: [], archivedAt: '2026-12-01' },
  ];
  const ids = (...args: [string | null, string[]?]) =>
    projectAgents(agents, ...args).map((a) => a.id);
  it('offers the agents of the project, and all of them while none is chosen', () => {
    expect(ids('p1')).toEqual(['all', 'p1']);
    expect(ids('p2')).toEqual(['all']);
    expect(ids(null)).toEqual(['all', 'p1']);
    expect(ids('')).toEqual(['all', 'p1']);
  });
  it('keeps an agent a step already names', () => {
    const steps = [{ targetKind: 'agent', target: 'p1', branches: null }];
    expect(ids('p2', stepAgents(steps))).toEqual(['all', 'p1']);
  });
});
