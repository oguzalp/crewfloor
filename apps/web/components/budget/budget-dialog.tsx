'use client';
import { useState } from 'react';
import type { BudgetScope, BudgetSummary } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';

const scopes: Record<BudgetScope, string> = {
  agent: 'Agent',
  department: 'Department',
  project: 'Project',
  workspace: 'Workspace',
};

/** Add a budget, or change an existing one's limit and warning; scope and period are fixed. */
export function BudgetDialog({
  open,
  budget,
  onClose,
  onSaved,
}: {
  open: boolean;
  budget: BudgetSummary | null;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const { snapshot, request, selectedProject } = useWorkspace();
  const [scope, setScope] = useState<BudgetScope>('project');
  const targets = {
    agent: snapshot.agents.filter((a) => !a.archivedAt),
    department: snapshot.departments,
    project: snapshot.projects,
    workspace: [],
  }[scope];
  const submit = async (form: FormData) => {
    const amounts = {
      limitUsd: Number(form.get('limitUsd')),
      warnPct: Number(form.get('warnPct')),
    };
    // The write returns the raw row (limit as a string); the list reloads from GET /budgets.
    if (budget) await request(`/budgets/${budget.id}`, amounts, 'PATCH');
    else
      await request('/budgets', {
        scope,
        scopeId: scope === 'workspace' ? null : form.get('scopeId'),
        period: form.get('period'),
        ...amounts,
      });
    await onSaved();
  };
  return (
    <FormDialog
      // Remount per budget so the uncontrolled fields show its values.
      key={budget?.id ?? 'new'}
      open={open}
      onClose={onClose}
      title={budget ? 'Edit budget' : 'Add budget'}
      message={budget ? 'Budget saved' : 'Budget added'}
      onSubmit={submit}
    >
      {budget ? (
        <p className="subtle">
          {budget.label} · {budget.period} {budget.scope} budget. Delete and add it again to change
          the scope or period.
        </p>
      ) : (
        <>
          <Field label="Scope">
            <SelectField
              name="scope"
              value={scope}
              onChange={(e) => setScope(e.target.value as BudgetScope)}
            >
              {Object.entries(scopes).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </SelectField>
          </Field>
          {scope !== 'workspace' && (
            <Field label="Target">
              <SelectField
                key={scope}
                name="scopeId"
                required
                defaultValue={(scope === 'project' && selectedProject) || undefined}
              >
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </SelectField>
            </Field>
          )}
          <Field label="Period" hint="Periods start at midnight, Europe/Berlin.">
            <SelectField name="period" defaultValue="month">
              <option value="day">Day</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
            </SelectField>
          </Field>
        </>
      )}
      <Field label="Limit (USD)">
        <input
          name="limitUsd"
          type="number"
          required
          min="0"
          step="0.01"
          defaultValue={budget?.limitUsd}
        />
      </Field>
      <Field label="Warn at (%)">
        <input
          name="warnPct"
          type="number"
          required
          min="1"
          max="100"
          step="1"
          defaultValue={budget?.warnPct ?? 80}
        />
      </Field>
    </FormDialog>
  );
}
