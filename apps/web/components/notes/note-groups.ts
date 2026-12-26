import type { AgentNote } from '@crewfloor/shared';

/** #191: one card per run; a suggestion whose run was deleted gets its own. */
export function noteGroups(suggestions: AgentNote[] = []) {
  const groups = new Map<string, AgentNote[]>();
  for (const note of suggestions) {
    const key = note.runId ?? note.id;
    groups.set(key, [...(groups.get(key) ?? []), note]);
  }
  return [...groups.values()];
}

/** Notes by project, projects by name and notes in the order a run gets them. */
export function notesByProject(notes: AgentNote[], name: (projectId: string) => string) {
  return [...new Set(notes.map((n) => n.projectId))]
    .map((projectId) => {
      const own = notes.filter((n) => n.projectId === projectId);
      return {
        projectId,
        name: name(projectId),
        kept: own.filter((n) => n.state === 'kept'),
        waiting: own.filter((n) => n.state === 'waiting'),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
