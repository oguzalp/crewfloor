'use client';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useWorkspace } from '../../shell/workspace';
import { Button } from '../../ui/button';
import { Dialog } from '../../ui/dialog';
import { ConnectStep } from './connect-step';
import { ContainerStep } from './container-step';
import { configChanged } from './config-changed';
import { draftFromSource, newDraft, toConfig, trackers, type Draft } from './draft';
import { FiltersStep } from './filters-step';
import { PreviewStep } from './preview-step';
import { StatusStep } from './status-step';
import { stepProblem } from './step-problem';

type Row = Record<string, any>;
const steps = ['Connection', 'Source', 'Filters', 'Status mapping', 'Preview'];
const bodies = [ContainerStep, FiltersStep, StatusStep];

/** Adds or edits a tracker source of any kind. Mounted per opening, so each starts clean. */
export function TrackerWizard({
  source,
  onClose,
  onSaved,
}: {
  source: Row | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { request, snapshot, act, error, setError, loading } = useWorkspace();
  const [draft, setDraft] = useState(() => (source ? draftFromSource(source) : newDraft('github')));
  const [step, setStep] = useState(0);
  const [problem, setProblem] = useState('');
  const connections = snapshot.connections.filter((c) =>
    trackers[draft.kind].connections.includes(c.kind),
  );
  const current: Draft = {
    ...draft,
    connectionId: draft.connectionId || String(connections[0]?.id ?? ''),
  };
  const oauth =
    connections.find((c) => c.id === current.connectionId)?.credentialSource === 'oauth';
  const go = (next: number) => {
    setProblem('');
    setError('');
    setStep(next);
  };
  // An edit answers the last complaint, so it is cleared.
  const change = (next: Draft) => {
    setProblem('');
    setDraft(next);
  };
  const save = () => {
    const found = stepProblem(0, current, oauth);
    if (found) return setProblem(found);
    return act(
      async () => {
        const body = {
          name: current.name.trim(),
          connectionId: current.connectionId,
          syncIntervalMinutes: Number(current.interval),
          importMode: current.importMode,
        };
        if (!source)
          await request('/task-sources', {
            ...body,
            kind: current.kind,
            config: toConfig(current),
          });
        else
          await request(
            `/task-sources/${source.id}`,
            configChanged(source, current) ? { ...body, config: toConfig(current) } : body,
            'PATCH',
          );
        onSaved();
        onClose();
      },
      source ? 'Tracker saved' : 'Tracker added',
    );
  };
  const Body = bodies[step - 1];
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={source ? `Edit ${trackers[draft.kind].label} source` : 'Add tracker'}
      description={`Step ${step + 1} of ${steps.length}: ${steps[step]}`}
    >
      {(problem || error) && (
        <div className="alert error" role="alert">
          {problem || error}
        </div>
      )}
      <form
        className="dialog-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (step === steps.length - 1) return void save();
          const found = stepProblem(step, current, oauth);
          if (found) return setProblem(found);
          setDraft(current);
          go(step + 1);
        }}
      >
        {step === 0 && (
          <ConnectStep
            draft={current}
            onChange={change}
            connections={connections as { id: string; name: string; credentialSource?: string }[]}
            editing={!!source}
          />
        )}
        {Body && <Body draft={current} onChange={change} />}
        {step === 4 && <PreviewStep draft={current} />}
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={() => (step ? go(step - 1) : onClose())}>
            {step ? 'Back' : 'Cancel'}
          </Button>
          {source && step < steps.length - 1 && (
            <Button type="button" variant="ghost" disabled={loading} onClick={() => void save()}>
              Save
            </Button>
          )}
          <Button key={step === 4 ? 'save' : 'next'} disabled={loading}>
            {loading ? (
              <Loader2 size={15} className="spin" />
            ) : step === steps.length - 1 ? (
              'Save'
            ) : (
              'Next'
            )}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
