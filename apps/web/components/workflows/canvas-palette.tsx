'use client';
import { Bot, GitBranch, GitMerge, GitPullRequestArrow, Split, Users } from 'lucide-react';
import { Button } from '../ui/button';
import { DRAG_KIND } from './workflow-canvas';
import type { StepKind } from './workflow-draft';

const ITEMS: { kind: StepKind; label: string; icon: typeof Bot }[] = [
  { kind: 'role', label: 'Role step', icon: Users },
  { kind: 'agent', label: 'Agent step', icon: Bot },
  { kind: 'open_pr', label: 'Open pull request', icon: GitPullRequestArrow },
  { kind: 'merge_gate', label: 'Merge gate', icon: GitMerge },
  { kind: 'branch', label: 'Branch', icon: GitBranch },
  { kind: 'parallel', label: 'Parallel', icon: Split },
];

/**
 * #133: drag a kind onto the canvas to place it there, or click it to add it after the selected
 * step (on that step's first route), or at the end.
 */
export function CanvasPalette({ onAdd }: { onAdd: (kind: StepKind) => void }) {
  return (
    <div role="toolbar" aria-label="Add a step" className="flex flex-wrap items-center gap-2">
      {ITEMS.map(({ kind, label, icon: Icon }) => (
        <Button
          key={kind}
          type="button"
          variant="outline"
          size="sm"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_KIND, kind);
            e.dataTransfer.effectAllowed = 'copy';
          }}
          onClick={() => onAdd(kind)}
          aria-label={`Add ${label.toLowerCase()}`}
        >
          <Icon size={14} /> {label}
        </Button>
      ))}
    </div>
  );
}
