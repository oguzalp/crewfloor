'use client';
import { statusLabels, toConfig, type Draft } from './draft';
import { QueryState } from './fields';
import { useRunnerQuery } from './use-runner-query';

/** The first matching items, read with the config that Save sends; nothing is stored. */
export function PreviewStep({ draft }: { draft: Draft }) {
  const pick = draft.importMode === 'pick';
  const query = useRunnerQuery(
    'preview',
    pick ? null : { kind: draft.kind, connectionId: draft.connectionId, config: toConfig(draft) },
  );
  const tasks = query.tasks;
  if (pick)
    return <p className="form-info">Nothing is imported until you pick it under Tasks → Import.</p>;
  return (
    <section aria-label="Preview">
      {tasks && (
        <>
          <p className="form-info">
            {tasks.length
              ? `${query.truncated ? 'The first ' : ''}${tasks.length} matching item${tasks.length === 1 ? '' : 's'}.`
              : 'Nothing matches yet. Saving still imports items that match later.'}
          </p>
          <ul className="tracker-preview">
            {tasks.map((t) => (
              <li key={t.externalId}>
                <span>{t.title}</span>
                <small>{statusLabels[t.status]}</small>
              </li>
            ))}
          </ul>
        </>
      )}
      <QueryState query={{ ...query, truncated: false }} />
    </section>
  );
}
