'use client';
import { trackerLists } from '@crewfloor/shared';
import type { StepProps } from './connect-step';
import { withContainer } from './draft';
import { Pick } from './fields';
import { useDiscover } from './use-runner-query';

const labels = {
  github: 'Repository',
  linear: 'Team',
  jira: 'Project',
  asana: 'Project',
  notion: 'Database',
};
const hints: Partial<Record<keyof typeof labels, string>> = {
  github: 'Only repositories the token can see are listed.',
  notion: 'Share the database with your integration first.',
};

/** Where the tasks come from, picked from what the token can see. */
export function ContainerStep({ draft, onChange }: StepProps) {
  const containers = useDiscover(draft, trackerLists[draft.kind][0]);
  const projects = useDiscover(draft, 'projects', draft.kind === 'linear' ? draft.container : '');
  // Notion lists database ids with dashes; the saved config has none.
  const items =
    draft.kind === 'notion'
      ? containers.items.map((x) => ({ ...x, id: x.id.replace(/-/g, '') }))
      : containers.items;
  return (
    <>
      <Pick
        label={labels[draft.kind]}
        hint={hints[draft.kind]}
        value={draft.container}
        items={items}
        query={containers}
        onChange={(v) => onChange(withContainer(draft, v))}
      />
      {draft.kind === 'linear' && draft.container && (
        <Pick
          label="Project"
          value={draft.projectId}
          items={projects.items}
          query={projects}
          onChange={(projectId) => onChange({ ...draft, projectId })}
        />
      )}
    </>
  );
}
