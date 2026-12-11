type Row = Record<string, any>;

/**
 * #25: the skills each project ships, from the runner's last scan (`settings.projectFiles`).
 * Runs on a project load them on their own; a library skill of the same name gives way there.
 */
export function projectSkills(
  settings: Row,
  projects: Row[],
): { project: string; slugs: string[] }[] {
  const scanned: { projectId: string; slugs: string[] }[] = settings?.projectFiles?.skills ?? [];
  return scanned.flatMap((x) => {
    const project = projects.find((p) => p.id === x.projectId && !p.archivedAt);
    return project && x.slugs.length ? [{ project: project.name as string, slugs: x.slugs }] : [];
  });
}
