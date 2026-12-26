'use client';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { TEAM_FILE_MAX, type TeamPlan } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { SelectField } from '../ui/select-field';
import { noChoices, type Choices } from './import-choices';
import { TeamPreview } from './team-preview';

/** #190: choose a team file, read all of it, then create the team or nothing. */
export function ImportTeamDialog({ onClose }: { onClose: () => void }) {
  const { snapshot, request, act, error, loading } = useWorkspace();
  const [content, setContent] = useState('');
  const [plan, setPlan] = useState<TeamPlan | null>(null);
  const [choices, setChoices] = useState<Choices>(noChoices);
  const needsProject = !!plan?.workflows.length;

  const read = (file: File | undefined) =>
    void act(async () => {
      setPlan(null);
      setChoices(noChoices);
      if (!file) return;
      if (file.size > TEAM_FILE_MAX) throw new Error('This file is larger than 1 MB');
      const text = await file.text();
      setPlan(await request('/teams/preview', { content: text }));
      setContent(text);
    });

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Import a team"
      description="Read what the file adds. Nothing is saved until you import it."
    >
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await request('/teams/import', { content, ...choices });
            onClose();
          }, 'Team imported');
        }}
      >
        <Field label="Team file" hint="A .crewfloor-team.json file, at most 1 MB.">
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => read(e.target.files?.[0])}
          />
        </Field>
        {plan && (
          <>
            <div>
              <strong>{plan.name}</strong>
              {plan.description && <p className="m-0 text-sm text-muted">{plan.description}</p>}
              <p className="m-0 text-sm text-muted">
                Someone else may have written this. Read the instructions before you import it.
              </p>
            </div>
            <TeamPreview plan={plan} choices={choices} onChange={setChoices} />
            {needsProject && (
              <Field label="Project for the workflows">
                <SelectField
                  required
                  value={choices.projectId ?? ''}
                  onChange={(e) => setChoices({ ...choices, projectId: e.target.value || null })}
                >
                  <option value="">Choose a project</option>
                  {snapshot.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </SelectField>
              </Field>
            )}
          </>
        )}
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={loading || !plan || (needsProject && !choices.projectId)}>
            {loading ? <Loader2 size={15} className="spin" /> : 'Import team'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
