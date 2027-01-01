'use client';
import { useEffect, useState } from 'react';
import { Workflow } from 'lucide-react';
import { Button } from '../ui/button';
import { SelectField } from '../ui/select-field';
import { useWorkspace } from '../shell/workspace';
import { MergeProblem } from '../workflows/merge-problem';

type Row = Record<string, any>;

/**
 * Starts one enabled workflow on this task (`POST /workflows/:id/instances`). The API refuses a
 * task already in an open workflow, an archived task and a disabled workflow, with the reason.
 */
export function TaskWorkflow({ task }: { task: Row }) {
  const { act, request, setError, loading } = useWorkspace();
  const [workflows, setWorkflows] = useState<Row[]>([]);
  const [picked, setPicked] = useState('');
  useEffect(() => {
    let alive = true;
    request('/workflows').then(
      (rows: Row[]) =>
        alive && setWorkflows(rows.filter((w) => w.enabled && !w.archivedAt && !w.singleAgentId)),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [request, setError]);
  if (!workflows.length) return null;
  const chosen = workflows.some((w) => w.id === picked) ? picked : workflows[0].id;
  return (
    <section className="flex flex-col gap-2" aria-label="Workflow">
      <h3 className="text-sm font-semibold">Workflow</h3>
      <div className="flex gap-2">
        <SelectField
          aria-label={`Workflow for ${task.title}`}
          value={chosen}
          onChange={(e) => setPicked(e.target.value)}
        >
          {workflows.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </SelectField>
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() =>
            void act(
              () => request(`/workflows/${chosen}/instances`, { taskId: task.id }),
              'Workflow started',
            )
          }
        >
          <Workflow size={12} /> Start workflow
        </Button>
      </div>
      <MergeProblem text={workflows.find((w) => w.id === chosen)?.mergeProblem} />
    </section>
  );
}
