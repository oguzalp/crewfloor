'use client';
import { useSearchParams } from 'next/navigation';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { emptySnapshot } from '../shell/lib/snapshot';
import { useWorkspace } from '../shell/workspace';
import { closeTask } from './task-address';
import { TaskDrawer } from './task-drawer';

/** #226: shows the task the address names (`?task=`) beside whichever page is open. */
export function TaskHost() {
  const { snapshot } = useWorkspace();
  const id = useSearchParams().get('task');
  const task = snapshot.tasks.find((t) => t.id === id) ?? null;
  // Before the first answer of /state nothing is known to be missing.
  const missing = !!id && !task && snapshot !== emptySnapshot;
  return (
    <>
      <TaskDrawer key={task?.id} task={task} onClose={closeTask} />
      <Dialog
        open={missing}
        onOpenChange={(open) => !open && closeTask()}
        title="Task not found"
        description="It was archived or deleted. Archived tasks are under More actions on Tasks."
      >
        <div className="dialog-actions">
          <Button onClick={closeTask}>Close</Button>
        </div>
      </Dialog>
    </>
  );
}
