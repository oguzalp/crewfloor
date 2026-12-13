'use client';
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { BatchPreview } from './batch-preview';
import { SelectField } from '../ui/select-field';

type Row = Record<string, any>;

/** Builds the POST /batches body; the name says what the batch covers, so strips tell batches apart. */
function batchBody(form: FormData, sources: Row[], projectId: string) {
  const milestone = Number(form.get('milestone')) || undefined;
  const label = String(form.get('label') ?? '').trim() || undefined;
  const sourceId = String(form.get('sourceId') ?? '') || null;
  const source = sources.find((s) => s.id === sourceId);
  const maxTasks = Number(form.get('maxTasks')) || null;
  const name = [
    source?.name ?? 'All tasks',
    milestone && `milestone ${milestone}`,
    label && `label ${label}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    name: name.slice(0, 100) || 'Backlog',
    sourceId,
    projectId,
    workflowId: form.get('workflowId'),
    maxParallel: Number(form.get('maxParallel')),
    rolling: form.get('rolling') === 'on',
    maxTasks,
    filter: { ...(milestone && { milestone }), ...(label && { labels: [label] }) },
  };
}

/** Run backlog: pick the tasks and a workflow, check the preview (a draft batch), then start it. */
export function RunBacklogDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { act, error, setError, loading, request, snapshot, selectedProject } = useWorkspace();
  const [sources, setSources] = useState<Row[]>([]);
  const [workflows, setWorkflows] = useState<Row[]>([]);
  const [projectId, setProjectId] = useState('');
  const [preview, setPreview] = useState<Row | null>(null);
  const [sourceId, setSourceId] = useState('');

  useEffect(() => {
    if (!open) return;
    Promise.all([request('/task-sources'), request('/workflows')])
      .then(([s, w]: Row[][]) => {
        // #70: local tasks can carry labels, so the local source runs a backlog too.
        setSources(s.filter((x) => !x.archivedAt));
        setWorkflows(w.filter((x) => x.enabled));
      })
      .catch((e: Error) => setError(e.message));
  }, [open, request, setError]);

  // #70: local tasks have no milestone; only the label filter applies to them.
  const local = sources.find((s) => s.id === sourceId)?.kind === 'local';
  const project = projectId || selectedProject || snapshot.projects[0]?.id || '';
  const projectWorkflows = workflows.filter((w) => w.projectId === project);

  // A draft holds no task, but cancelling it keeps the batch list to batches the user started.
  const discard = () => {
    if (preview) void act(() => request(`/batches/${preview.id}/cancel`, {}));
    setPreview(null);
  };
  const close = () => {
    discard();
    onClose();
  };
  const start = () =>
    void act(async () => {
      await request(`/batches/${preview!.id}/start`, {});
      setPreview(null);
      onClose();
    }, 'Batch started');

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && close()}
      title="Run backlog"
      description="Run open tasks through a workflow, one source or all of them. Check the preview, then start."
    >
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {preview ? (
        <div className="dialog-form">
          <BatchPreview batch={preview} />
          <div className="dialog-actions">
            <Button type="button" variant="ghost" onClick={discard}>
              Back
            </Button>
            <Button onClick={start} disabled={loading || !preview.counts.pending}>
              {loading ? <Loader2 size={15} className="spin" /> : 'Start'}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            const body = batchBody(new FormData(e.currentTarget), sources, project);
            void act(async () => setPreview(await request('/batches', body)));
          }}
        >
          <Field label="Tasks">
            <SelectField
              name="sourceId"
              aria-label="Task source"
              onChange={(e) => setSourceId(e.target.value)}
            >
              {/* #93: every task on the board, local and imported. */}
              <option value="">All tasks</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
          </Field>
          <div className="form-row">
            {!local && (
              <Field label="Milestone number">
                <input name="milestone" type="number" min={1} placeholder="Any" />
              </Field>
            )}
            <Field label="Label">
              <input name="label" maxLength={50} placeholder="Any" />
            </Field>
          </div>
          <Field label="Project">
            <SelectField
              aria-label="Project"
              value={project}
              onChange={(e) => setProjectId(e.target.value)}
              required
            >
              {snapshot.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </SelectField>
          </Field>
          <div className="form-row">
            <Field
              label="Workflow"
              hint={projectWorkflows.length ? undefined : 'No enabled workflow in this project.'}
            >
              <SelectField name="workflowId" aria-label="Workflow" required>
                {projectWorkflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </SelectField>
            </Field>
            <Field label="Parallel limit">
              <input name="maxParallel" type="number" min={1} max={10} defaultValue={2} required />
            </Field>
          </div>
          <Field label="Stop after" hint="Tasks to take; empty means no limit.">
            <input name="maxTasks" type="number" min={1} max={500} placeholder="No limit" />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="rolling" className="size-3.5 accent-accent" />
            Keep picking up new tasks that match
          </label>
          <div className="dialog-actions">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button disabled={loading}>
              {loading ? <Loader2 size={15} className="spin" /> : 'Preview'}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
