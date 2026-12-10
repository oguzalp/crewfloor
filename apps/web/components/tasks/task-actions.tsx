'use client';
import { useState } from 'react';
import { Archive, Pencil, Trash2 } from 'lucide-react';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import { TaskDialog } from './task-dialog';

type Row = Record<string, any>;

/**
 * Edit (local tasks: a tracker owns its brief), Archive (off the board, history kept) and Delete
 * (a local task that never ran; the API refuses the rest).
 */
export function TaskActions({ task, onClose }: { task: Row; onClose: () => void }) {
  const { snapshot, act, request, loading } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const local = !task.externalId;
  const ran = snapshot.runs.some((r) => r.taskId === task.id);
  const archive = () => {
    if (!confirm(`Archive «${task.title}»? It leaves the board; its runs stay.`)) return;
    void act(async () => {
      await request(`/tasks/${task.id}/archive`, {});
      onClose();
    }, 'Task archived');
  };
  const remove = () => {
    if (!confirm(`Delete «${task.title}»? This cannot be undone.`)) return;
    void act(async () => {
      await request(`/tasks/${task.id}`, undefined, 'DELETE');
      onClose();
    }, 'Task deleted');
  };
  return (
    <div className="flex flex-wrap gap-2">
      {local && (
        <Button size="sm" variant="outline" disabled={loading} onClick={() => setEditing(true)}>
          <Pencil size={12} /> Edit
        </Button>
      )}
      <Button size="sm" variant="outline" disabled={loading} onClick={archive}>
        <Archive size={12} /> Archive
      </Button>
      {local && !ran && (
        <Button size="sm" variant="ghost" disabled={loading} onClick={remove}>
          <Trash2 size={12} /> Delete
        </Button>
      )}
      <TaskDialog open={editing} task={task} onClose={() => setEditing(false)} />
    </div>
  );
}
