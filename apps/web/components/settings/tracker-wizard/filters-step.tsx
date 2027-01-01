'use client';
import { useState } from 'react';
import type { GithubMatch } from '@crewfloor/shared';
import { Field } from '../../shell/common';
import type { StepProps } from './connect-step';
import type { Draft } from './draft';
import { CheckList, Pick } from './fields';
import { useDiscover } from './use-runner-query';

const matches: { id: GithubMatch; name: string }[] = [
  { id: 'any_label', name: 'Issues with any of the labels I pick' },
  { id: 'all_labels', name: 'Issues with all of the labels I pick' },
  { id: 'every_issue', name: 'Every open issue' },
];

type FilterProps = StepProps & { set: (patch: Partial<Draft>) => void };

function GithubFilters({ draft, set }: FilterProps) {
  const labels = useDiscover(draft, 'labels', draft.container);
  const milestones = useDiscover(draft, 'milestones', draft.container);
  return (
    <>
      <Pick
        label="Issues to import"
        value={draft.match}
        items={matches}
        hint={
          draft.match === 'every_issue'
            ? 'On a public repository anyone can open an issue, and each one becomes a task here.'
            : undefined
        }
        onChange={(match) => set({ match: match as GithubMatch })}
      />
      {draft.match !== 'every_issue' && (
        <CheckList
          label="Labels"
          values={draft.labels}
          items={labels.items}
          query={labels}
          onChange={(v) => set({ labels: v })}
        />
      )}
      <Pick
        label="Milestone"
        none="Any milestone"
        value={draft.milestone}
        items={milestones.items}
        query={milestones}
        onChange={(milestone) => set({ milestone })}
      />
    </>
  );
}

function LinearFilters({ draft, set }: FilterProps) {
  const labels = useDiscover(draft, 'labels', draft.container);
  const states = useDiscover(draft, 'states', draft.container);
  return (
    <>
      <CheckList
        label="Labels (optional; an issue needs all of them)"
        values={draft.labels}
        items={labels.items}
        query={labels}
        onChange={(v) => set({ labels: v })}
      />
      <CheckList
        label="Leave out issues with any of these labels (for example on-hold, wontfix)"
        values={draft.excludeLabels}
        items={labels.items}
        query={labels}
        onChange={(v) => set({ excludeLabels: v })}
      />
      <CheckList
        label="Leave out issues in these states (for example Backlog)"
        values={draft.excludeStates}
        // A closed state stays importable: sync must still see an issue move to done.
        items={states.items.filter(
          (x) => !['completed', 'canceled', 'duplicate'].includes(String(x.extra?.type)),
        )}
        query={states}
        onChange={(v) => set({ excludeStates: v })}
      />
    </>
  );
}

const list = (value: string) =>
  value
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

// Jira has no label list per project, so its labels are the one filter typed by name.
function JiraFilters({ draft, set }: FilterProps) {
  const statuses = useDiscover(draft, 'statuses', draft.container);
  const [text, setText] = useState(draft.labels.join(', '));
  return (
    <>
      <Field label="Labels (optional)" hint="Comma-separated; an issue needs all of them.">
        <input
          value={text}
          placeholder="agent"
          onChange={(e) => {
            setText(e.target.value);
            set({ labels: list(e.target.value) });
          }}
        />
      </Field>
      <CheckList
        label="Statuses (optional; none imports every status)"
        values={draft.statuses}
        items={statuses.items}
        query={statuses}
        onChange={(v) => set({ statuses: v })}
      />
    </>
  );
}

function AsanaFilters({ draft, set }: FilterProps) {
  const sections = useDiscover(draft, 'sections', draft.container);
  const tags = useDiscover(draft, 'tags', draft.container);
  return (
    <>
      <Pick
        label="Section"
        none="Any section"
        value={draft.section}
        items={sections.items}
        query={sections}
        onChange={(section) => set({ section })}
      />
      <Pick
        label="Tag"
        none="Any tag"
        value={draft.tag}
        items={tags.items}
        query={tags}
        onChange={(tag) => set({ tag })}
      />
    </>
  );
}

function NotionFilters({ draft, set }: FilterProps) {
  const properties = useDiscover(draft, 'properties', draft.container);
  const filter = properties.items.find((x) => x.id === draft.filterProperty);
  return (
    <>
      <Pick
        label="Status property"
        value={draft.statusProperty}
        items={properties.items.filter((x) => x.extra?.type !== 'multi_select')}
        query={properties}
        onChange={(statusProperty) => set({ statusProperty, map: {} })}
      />
      <Pick
        label="Filter property"
        none="No filter"
        value={draft.filterProperty}
        items={properties.items}
        onChange={(filterProperty) => set({ filterProperty, filterValue: '' })}
      />
      {draft.filterProperty && (
        <Pick
          label="Filter value"
          value={draft.filterValue}
          items={(filter?.extra?.options ?? []).map((o) => ({ id: o, name: o }))}
          onChange={(filterValue) => set({ filterValue })}
        />
      )}
    </>
  );
}

const filters = {
  github: GithubFilters,
  linear: LinearFilters,
  jira: JiraFilters,
  asana: AsanaFilters,
  notion: NotionFilters,
};

export function FiltersStep(props: StepProps) {
  const Filters = filters[props.draft.kind];
  return (
    <>
      {props.draft.importMode === 'pick' && (
        <p className="form-info">
          You pick the items under Tasks → Import, so these filters are not applied. Leave them
          empty.
        </p>
      )}
      <Filters {...props} set={(patch) => props.onChange({ ...props.draft, ...patch })} />
    </>
  );
}
