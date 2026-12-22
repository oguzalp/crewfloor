'use client';
import type { TrackerKind } from '@crewfloor/shared';
import { Field } from '../../shell/common';
import { SelectField } from '../../ui/select-field';
import { newDraft, trackers, type Draft } from './draft';

export type StepProps = { draft: Draft; onChange: (draft: Draft) => void };

/** Tracker, name and connection. The token itself stays on the runner host behind the connection. */
export function ConnectStep({
  draft,
  onChange,
  connections,
  editing,
}: StepProps & {
  connections: { id: string; name: string; credentialSource?: string }[];
  editing: boolean;
}) {
  // An OAuth sign-in needs no account email.
  const oauth = connections.find((c) => c.id === draft.connectionId)?.credentialSource === 'oauth';
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  return (
    <>
      <Field label="Tracker">
        <SelectField
          value={draft.kind}
          disabled={editing}
          onChange={(e) => onChange(newDraft(e.target.value as TrackerKind, draft.name))}
        >
          {Object.entries(trackers).map(([kind, t]) => (
            <option key={kind} value={kind}>
              {t.label}
            </option>
          ))}
        </SelectField>
      </Field>
      <Field label="Name">
        <input
          value={draft.name}
          maxLength={100}
          placeholder="Product backlog"
          onChange={(e) => set({ name: e.target.value })}
        />
      </Field>
      <Field
        label="Connection"
        hint={
          connections.length
            ? undefined
            : `Add ${trackers[draft.kind].needs} connection in Settings → Connections first.`
        }
      >
        <SelectField
          value={draft.connectionId}
          onChange={(e) => set({ connectionId: e.target.value })}
        >
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
      </Field>
      <Field label="Import">
        <SelectField
          value={draft.importMode}
          onChange={(e) => set({ importMode: e.target.value as Draft['importMode'] })}
        >
          <option value="filter">Everything that matches the filters</option>
          <option value="pick">Only items I pick</option>
        </SelectField>
      </Field>
      <Field label="Sync every (minutes)">
        <input
          type="number"
          min={1}
          max={1440}
          value={draft.interval}
          onChange={(e) => set({ interval: e.target.value })}
        />
      </Field>
      {draft.kind === 'jira' && (
        <>
          <Field label="Jira site">
            <input
              value={draft.site}
              placeholder="acme.atlassian.net"
              spellCheck={false}
              onChange={(e) => set({ site: e.target.value })}
            />
          </Field>
          {!oauth && (
            <Field label="Account email" hint="The Atlassian account that owns the API token.">
              <input
                type="email"
                value={draft.email}
                onChange={(e) => set({ email: e.target.value })}
              />
            </Field>
          )}
        </>
      )}
    </>
  );
}
