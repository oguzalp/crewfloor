'use client';
import { useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { taskStatusSchema, type WorkflowStep } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Drawer } from '../ui/drawer';
import { useWorkspace } from '../shell/workspace';
import { label } from '../shell/lib/format';
import { EditorField } from '../agents/editor-field';
import { issuesByField } from '../agents/agent-form';
import { newStep, rolePick, swapSteps, validateForm, workflowToForm } from './workflow-form';
import type { WorkflowForm, WorkflowRow } from './workflow-form';
import { StepEditor } from './workflow-step-editor';
import { SelectField } from '../ui/select-field';
import { UnattendedField } from './unattended-field';
import { useFocusStep } from './use-focus-step';

/** DESIGN "Workflows": create (`workflow: null`) or edit one workflow, validated by the shared contract. */
export function WorkflowEditor(props: {
  workflow: WorkflowRow | null;
  sources: Record<string, any>[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  focusStep?: number; // #129: open scrolled to this step
}) {
  const { workflow, onClose } = props;
  useFocusStep(props.focusStep);
  const { snapshot, request, selectedProject } = useWorkspace();
  const [form, setForm] = useState<WorkflowForm>(() =>
    workflowToForm(workflow, selectedProject ?? snapshot.projects[0]?.id ?? ''),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<WorkflowForm>) => setForm((f) => ({ ...f, ...patch }));
  const agents = snapshot.agents.filter((a) => !a.archivedAt);
  const roles = [...new Set(agents.map((a) => a.role as string).filter(Boolean))];
  const names = form.steps.map((s) => s.name);
  // #27: every label on the tasks, suggested for branch steps.
  const labels = [...new Set(snapshot.tasks.flatMap((t) => t.labels ?? []))].sort();
  const setStep = (i: number, patch: Partial<WorkflowStep>) =>
    set({ steps: form.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const move = (i: number, delta: -1 | 1) => set({ steps: swapSteps(form.steps, i, delta) });

  const save = async () => {
    const { body, errors: refused } = validateForm(form);
    if (!body) return setErrors(refused);
    setSaving(true);
    setErrors({});
    try {
      await (workflow
        ? request(`/workflows/${workflow.id}`, body, 'PUT')
        : request('/workflows', body));
      await props.onSaved();
      onClose();
    } catch (e: any) {
      setErrors(e.issues?.length ? issuesByField(e.issues) : { '': e.message });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={workflow ? workflow.name : 'New workflow'}
      size="lg"
      resizeKey="workflow-editor"
    >
      <form
        className="dialog-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {errors[''] && (
          <div className="alert error" role="alert">
            {errors['']}
          </div>
        )}
        <fieldset disabled={saving} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          <EditorField label="Name" error={errors.name}>
            <input value={form.name} onChange={(e) => set({ name: e.target.value })} />
          </EditorField>
          <EditorField label="Project" error={errors.projectId}>
            <SelectField
              value={form.projectId}
              onChange={(e) => set({ projectId: e.target.value })}
            >
              {snapshot.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </SelectField>
          </EditorField>
          <div className="grid grid-cols-2 gap-3">
            <EditorField label="Trigger: task status" error={errors.trigger}>
              <SelectField
                value={form.status}
                onChange={(e) => set({ status: e.target.value as WorkflowForm['status'] })}
              >
                <option value="">No trigger (manual or batch)</option>
                {taskStatusSchema.options.map((s) => (
                  <option key={s} value={s}>
                    {label(s)}
                  </option>
                ))}
              </SelectField>
            </EditorField>
            <EditorField label="Trigger: task source">
              <SelectField
                value={form.sourceId}
                disabled={!form.status}
                onChange={(e) => set({ sourceId: e.target.value })}
              >
                <option value="">Any source</option>
                {props.sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </SelectField>
            </EditorField>
            <EditorField
              label="Loop limit"
              error={errors.loopLimit}
              hint="Times a step may go back"
            >
              <input
                type="number"
                min={1}
                max={10}
                value={form.loopLimit}
                onChange={(e) => set({ loopLimit: Number(e.target.value) })}
              />
            </EditorField>
            <EditorField label="Hand-off limit" error={errors.maxDepth}>
              <input
                type="number"
                min={1}
                max={50}
                value={form.maxDepth}
                onChange={(e) => set({ maxDepth: Number(e.target.value) })}
              />
            </EditorField>
          </div>
          <UnattendedField form={form} set={set} error={errors.maxDenials} />
          <h3 className="text-md font-medium">Steps</h3>
          {errors.steps && <small className="error-text">{errors.steps}</small>}
          {form.steps.map((step, i) => (
            <StepEditor
              key={i}
              step={step}
              index={i}
              count={form.steps.length}
              names={names}
              agents={agents}
              roles={roles}
              labels={labels}
              pick={
                step.targetKind === 'role'
                  ? rolePick(step.target, agents, snapshot.runs, snapshot.settings.killSwitch)
                  : null
              }
              error={errors[`steps.${i}`]}
              onChange={(patch) => setStep(i, patch)}
              onMove={(delta) => move(i, delta)}
              onRemove={() => set({ steps: form.steps.filter((_, j) => j !== i) })}
            />
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={form.steps.length >= 20}
            onClick={() => set({ steps: [...form.steps, newStep(form.steps.length + 1)] })}
          >
            <Plus size={14} /> Add step
          </Button>
        </fieldset>
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving}>
            {saving ? (
              <Loader2 size={15} className="spin" />
            ) : workflow ? (
              'Save'
            ) : (
              'Create workflow'
            )}
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
