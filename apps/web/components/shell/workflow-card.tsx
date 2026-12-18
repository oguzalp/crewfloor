'use client';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { RunLine, type Card } from './approval-card';

const stopReasons: Record<string, string> = {
  loop_limit: 'The step went back more often than the loop limit allows.',
  max_depth: 'The workflow reached its hand-off limit.',
  agent_declined: 'The step sent the task to you instead of moving on.',
  tests_gate: "The step finished, but its reported tests do not meet the step's test gate.",
  step_failed: 'The step could not finish.',
  budget: 'The step was stopped by its budget.',
  interrupted: 'The step was interrupted; it is never restarted by itself.',
};

/** A workflow asks before a step (`start_step`) or stopped and waits for a human decision. */
export function WorkflowCard({ approval: a, decide, disabled }: Card) {
  const r = a.request;
  const starting = r.action === 'start_step';
  return (
    <>
      <div className="flex items-center gap-2 text-sm font-medium">
        <Badge>workflow</Badge>
        {r.title}
      </div>
      <p className="py-1 text-xs text-muted">
        Task «{r.taskTitle}» · step {r.stepName}
        {!starting && <> · {stopReasons[r.reason] ?? r.reason}</>}
      </p>
      {r.error && <p className="py-1 font-mono text-xs text-muted">{r.error}</p>}
      <RunLine runId={a.runId} />
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          data-shortcut="r"
          onClick={() => decide(a.id, 'deny')}
        >
          {starting ? 'Skip' : 'Stop workflow'}
        </Button>
        <Button
          size="sm"
          disabled={disabled}
          data-shortcut="a"
          onClick={() => decide(a.id, 'allow')}
        >
          {starting ? 'Start' : 'Try again'}
        </Button>
      </div>
    </>
  );
}
