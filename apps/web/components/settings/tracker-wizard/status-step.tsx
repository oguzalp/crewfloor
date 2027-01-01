'use client';
import { useEffect } from 'react';
import { taskStatusSchema, type TaskStatus } from '@crewfloor/shared';
import type { StepProps } from './connect-step';
import { defaultStatus, filterLabels, namedStatuses, statusLabels, type Names } from './draft';
import { githubLabelChoices, githubNames, linearNames } from './names';
import { Pick, QueryState } from './fields';
import { useDiscover } from './use-runner-query';

const closing = 'Done needs no label: a done task closes its issue, and the other way round.';
const githubInfo = {
  native: `${closing} In progress and Review use GitHub's own issue status. GitHub has no Blocked status, so that one is a label.`,
  labels: `${closing} This repository shows no GitHub issue statuses, so labels stand for the rest; Crewfloor swaps them as a task moves.`,
};

/** GitHub and Linear: which label or state stands for each in-between status. */
function NamedMapping({ draft, onChange }: StepProps) {
  const github = draft.kind === 'github';
  const query = useDiscover(draft, github ? 'labels' : 'states', draft.container);
  // Empty without GitHub's issue statuses (in preview); a failed answer falls back to labels too.
  const statuses = useDiscover(draft, 'states', github ? draft.container : '');
  const native = github && statuses.items.length > 0;
  const names: Names = draft.names ?? {};
  const listed = !query.loading && !query.error && !statuses.loading;
  useEffect(() => {
    if (draft.names !== null || !listed) return;
    const names = github
      ? githubNames(query.items, filterLabels(draft), native)
      : linearNames(query.items);
    onChange({ ...draft, names });
  }, [draft, github, native, listed, query.items, onChange]);
  // A status label that is also a filter label would drop the issue from the import.
  const items =
    github && listed ? githubLabelChoices(query.items, filterLabels(draft)) : query.items;
  return (
    <>
      <p className="form-info">
        {github
          ? githubInfo[native ? 'native' : 'labels']
          : 'Completed states are done and started states are in progress, unless named here.'}
      </p>
      {namedStatuses.map((status) => (
        <Pick
          key={status}
          label={`${statusLabels[status]} ${github ? 'label' : 'state'}`}
          none={native && status !== 'blocked' ? "GitHub's own status" : 'None'}
          value={names[status] ?? ''}
          items={items}
          onChange={(v) => onChange({ ...draft, names: { ...names, [status]: v } })}
        />
      ))}
      <QueryState query={statuses.loading ? statuses : query} />
    </>
  );
}

const what = { jira: 'statuses', asana: 'sections', notion: 'properties' };

/** Jira, Asana, Notion: what each of the tracker's statuses means here. */
function MapMapping({ draft, onChange }: StepProps) {
  const query = useDiscover(draft, what[draft.kind as keyof typeof what], draft.container);
  const listed =
    draft.kind === 'notion'
      ? (query.items.find((x) => x.id === draft.statusProperty)?.extra?.options ?? [])
      : query.items.map((x) => x.id);
  const names = [...new Set([...listed, ...Object.keys(draft.map)])];
  const set = (name: string, status: string) => {
    const map = { ...draft.map };
    if (status) map[name] = status as TaskStatus;
    else delete map[name];
    onChange({ ...draft, map });
  };
  return (
    <>
      {draft.kind === 'asana' && <p className="form-info">A completed task is always done.</p>}
      {names.map((name) => {
        const category = query.items.find((x) => x.id === name)?.extra?.type;
        const fallback = defaultStatus(draft.kind === 'jira' ? category : undefined);
        return (
          <Pick
            key={name}
            label={name}
            none={`Default (${statusLabels[fallback]})`}
            value={draft.map[name] ?? ''}
            items={taskStatusSchema.options.map((s) => ({ id: s, name: statusLabels[s] }))}
            onChange={(v) => set(name, v)}
          />
        );
      })}
      <QueryState query={query} />
    </>
  );
}

export function StatusStep(props: StepProps) {
  const named = props.draft.kind === 'github' || props.draft.kind === 'linear';
  return named ? <NamedMapping {...props} /> : <MapMapping {...props} />;
}
