'use client';
import { Button } from '../ui/button';

type Row = Record<string, any>;

const trackerFields = ['title', 'description', 'labels', 'priority'] as const;

/**
 * #93: the fields edited on the board, which a sync no longer overwrites, with a way back to the
 * tracker's latest version.
 */
export function EditedHere({ task, onReset }: { task: Row; onReset: (body: Row) => void }) {
  const synced = task.synced as Row | null;
  if (!synced) return null;
  // #227: a tracker without priorities has none to compare with.
  const edited = trackerFields.filter(
    (f) => synced[f] !== undefined && JSON.stringify(task[f]) !== JSON.stringify(synced[f]),
  );
  if (!edited.length) return null;
  return (
    <p className="subtle flex flex-wrap items-center gap-2 text-xs" role="note">
      Edited here: {edited.join(', ')}. Sync keeps these.
      <Button
        size="sm"
        variant="ghost"
        onClick={() => onReset(Object.fromEntries(edited.map((f) => [f, synced[f]])))}
      >
        Use tracker version
      </Button>
    </p>
  );
}
