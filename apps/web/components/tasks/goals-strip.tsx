'use client';
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { goalStatusSchema } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { label } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { MarkdownEditor } from '../ui/markdown-editor';
import { SelectField } from '../ui/select-field';

type Row = Record<string, any>;

/** The Goals strip at the top of the Tasks board: progress is done tasks over linked tasks. */
export function GoalsStrip() {
  const { snapshot } = useWorkspace();
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Goals" className="goals-strip">
      {snapshot.goals.map((goal) => (
        <GoalCard key={goal.id} goal={goal} />
      ))}
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus size={14} /> New goal
      </Button>
      <GoalDialog open={open} onClose={() => setOpen(false)} />
    </section>
  );
}

function GoalCard({ goal }: { goal: Row }) {
  const { act, request } = useWorkspace();
  const percent = goal.taskCount ? Math.round((goal.doneCount / goal.taskCount) * 100) : 0;
  return (
    <article className="goal-card" aria-label={`Goal ${goal.title}`}>
      <h3 title={goal.description}>{goal.title}</h3>
      <p>
        <span className="font-mono">
          {goal.doneCount}/{goal.taskCount}
        </span>{' '}
        tasks done{goal.targetDate ? ` · due ${goal.targetDate}` : ''}
      </p>
      <div
        role="meter"
        aria-label={`${goal.title} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="relative h-1.5 overflow-hidden rounded-pill bg-panel-2"
      >
        <div
          className="absolute inset-y-0 left-0 bg-status-working"
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="task-meta">
        <SelectField
          aria-label={`Status of goal ${goal.title}`}
          value={goal.status}
          onChange={(e) =>
            void act(() => request(`/goals/${goal.id}`, { status: e.target.value }, 'PATCH'))
          }
        >
          {goalStatusSchema.options.map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </SelectField>
        <Button
          size="icon"
          variant="ghost"
          aria-label={`Delete goal ${goal.title}`}
          onClick={() => void act(() => request(`/goals/${goal.id}`, undefined, 'DELETE'))}
        >
          <Trash2 size={14} />
        </Button>
      </div>
    </article>
  );
}

function GoalDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { request } = useWorkspace();
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="New goal"
      onSubmit={(form) =>
        request('/goals', {
          title: form.get('title'),
          description: form.get('description'),
          targetDate: form.get('targetDate') || null,
        })
      }
    >
      <Field label="Goal title">
        <input name="title" required placeholder="What should the company achieve?" />
      </Field>
      <Field label="Why it matters">
        <MarkdownEditor
          name="description"
          rows={3}
          placeholder="Agents see this with their task."
        />
      </Field>
      <Field label="Target date">
        <input name="targetDate" type="date" />
      </Field>
    </FormDialog>
  );
}
