import { Plus, X } from 'lucide-react';
import { runtimeCatalog } from '@crewfloor/shared';
import { EditorField, Section, type SectionProps } from './editor-field';
import { SelectField } from '../ui/select-field';

export function SubagentsSection({ form, set, errors }: SectionProps) {
  const models = runtimeCatalog[form.runtime].models;
  const update = (i: number, patch: Partial<AgentFormSubagent>) =>
    set({ subagents: form.subagents.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <Section id="agent-subagents" title="Subagents">
      {form.subagents.map((sub, i) => (
        <div
          key={i}
          className="mb-2 flex items-end gap-2 rounded-control border border-dashed border-line p-2"
        >
          <EditorField label="Subagent name">
            <input value={sub.slug} onChange={(e) => update(i, { slug: e.target.value })} />
          </EditorField>
          <EditorField label="Subagent description">
            <input
              value={sub.description}
              onChange={(e) => update(i, { description: e.target.value })}
            />
          </EditorField>
          <EditorField label="Subagent model">
            {models ? (
              <SelectField
                value={sub.model ?? ''}
                onChange={(e) => update(i, { model: e.target.value || null })}
              >
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m || 'Agent model'}
                  </option>
                ))}
              </SelectField>
            ) : (
              <input
                value={sub.model ?? ''}
                placeholder="Agent model"
                onChange={(e) => update(i, { model: e.target.value || null })}
              />
            )}
          </EditorField>
          <button
            type="button"
            className="icon-button mb-5"
            aria-label={`Remove subagent ${sub.slug}`}
            onClick={() => set({ subagents: form.subagents.filter((_, j) => j !== i) })}
          >
            <X size={15} />
          </button>
        </div>
      ))}
      {errors.subagents && <small className="error-text">{errors.subagents}</small>}
      <button
        type="button"
        className="text-button teal self-start"
        onClick={() =>
          set({
            subagents: [
              ...form.subagents,
              { slug: '', description: '', instructions: '', model: null, tools: null },
            ],
          })
        }
      >
        <Plus size={14} /> Add subagent
      </button>
    </Section>
  );
}
type AgentFormSubagent = SectionProps['form']['subagents'][number];

export function BudgetSection({ form, set, errors }: SectionProps) {
  return (
    <Section id="agent-budget" title="Budget">
      <div className="form-row">
        <EditorField
          label="Monthly limit ($)"
          error={errors.budgetMonthlyUsd}
          hint="Empty = no limit"
        >
          <input
            type="number"
            min={0}
            step="0.01"
            value={form.budgetMonthlyUsd}
            onChange={(e) => set({ budgetMonthlyUsd: e.target.value })}
          />
        </EditorField>
        <EditorField label="Per-run cap ($)" error={errors.runCapUsd} hint="Empty = no cap">
          <input
            type="number"
            min={0}
            step="0.01"
            value={form.runCapUsd}
            onChange={(e) => set({ runCapUsd: e.target.value })}
          />
        </EditorField>
      </div>
      <EditorField label={`Warn at ${form.budgetWarnPct} %`} error={errors.budgetWarnPct}>
        <input
          type="range"
          min={50}
          max={95}
          step={5}
          value={form.budgetWarnPct}
          onChange={(e) => set({ budgetWarnPct: Number(e.target.value) })}
        />
      </EditorField>
    </Section>
  );
}
