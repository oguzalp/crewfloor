'use client';
import { useState } from 'react';
import { Play, Plus, Trash2 } from 'lucide-react';
import { goalStatusSchema } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { label } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { MarkdownEditor } from '../ui/markdown-editor';
import { SelectField } from '../ui/select-field';
import { RunBacklogDialog } from './run-backlog-dialog';

type Row = Record<string, any>;

/** The Goals strip at the top of the Tasks board: progress is done tasks over linked tasks. */
export function GoalsStrip() {
  const { snapshot } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  return (
    <section aria-label="Goals" className="goals-strip">
      {snapshot.goals.map((goal) => (
        <GoalCard key={goal.id} goal={goal} onRun={() => setRunId(goal.id)} />
      ))}
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus size={14} /> New goal
      </Button>
      <GoalDialog open={open} onClose={() => setOpen(false)} />
      <RunBacklogDialog
        // Remount per goal, so the dialog starts in its project.
        key={runId}
        open={!!runId}
        goal={snapshot.goals.find((g) => g.id === runId)}
        onClose={() => setRunId(null)}
      />
    </section>
  );
}

function GoalCard({ goal, onRun }: { goal: Row; onRun: () => void }) {
  const { act, request, snapshot } = useWorkspace();
  const project = snapshot.projects.find((p) => p.id === goal.projectId);
  const percent = goal.taskCount ? Math.round((goal.doneCount / goal.taskCount) * 100) : 0;
  return (
    <article className="goal-card" aria-label={`Goal ${goal.title}`}>
      <h3 title={goal.description}>{goal.title}</h3>
      <p>
        <span className="font-mono">
          {goal.doneCount}/{goal.taskCount}
        </span>{' '}
        tasks done{goal.targetDate ? ` · due ${goal.targetDate}` : ''}
        {project ? ` · ${project.name}` : ''}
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
        {goal.status === 'active' && goal.doneCount < goal.taskCount && (
          <Button
            size="sm"
            variant="outline"
            aria-label={`Run goal ${goal.title}`}
            title="Run its open tasks through a workflow or with one agent"
            onClick={onRun}
          >
            <Play size={12} /> Run goal
          </Button>
        )}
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
  const { request, snapshot, selectedProject } = useWorkspace();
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
          projectId: form.get('projectId') || undefined,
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
      {snapshot.projects.length > 0 && (
        <Field label="Project" hint="The goal’s tasks run here.">
          <SelectField
            name="projectId"
            aria-label="Project"
            defaultValue={selectedProject ?? snapshot.projects[0].id}
            required
          >
            {snapshot.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
        </Field>
      )}
      <Field label="Target date">
        <input name="targetDate" type="date" />
      </Field>
    </FormDialog>
  );
}
