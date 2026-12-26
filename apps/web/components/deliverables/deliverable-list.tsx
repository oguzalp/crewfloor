'use client';
import { useState } from 'react';
import { Download } from 'lucide-react';
import type { Deliverable, DeliverableState } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { relative } from '../shell/lib/format';
import { DeliverableDialog } from './deliverable-dialog';

const states: Record<DeliverableState, { text: string; variant: 'waiting' | 'done' | 'stopped' }> =
  {
    waiting: { text: 'Waiting', variant: 'waiting' },
    approved: { text: 'Approved', variant: 'done' },
    changes_requested: { text: 'Changes requested', variant: 'stopped' },
  };

export const contentUrl = (d: Deliverable) => `/api/v1/deliverables/${d.id}/content`;

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const typeNames: Record<string, string> = {
  'text/markdown': 'Markdown',
  'text/plain': 'Text',
  'application/pdf': 'PDF',
  'application/octet-stream': 'File',
};
const typeName = (mime: string) =>
  typeNames[mime] ?? mime.replace('image/', '').toUpperCase() + ' image';

function Row({ item: d, onOpen }: { item: Deliverable; onOpen: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {d.name}
          {d.plan && <span className="text-muted"> · Plan</span>}
          {d.version > 1 && <span className="text-muted"> · v{d.version}</span>}
        </p>
        {d.title && <p className="truncate text-xs">{d.title}</p>}
        <p className="text-xs text-muted">
          {[typeName(d.mime), fileSize(d.size), d.agentName, relative(d.createdAt)]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <Badge variant={states[d.state].variant}>{states[d.state].text}</Badge>
      <Button
        size="sm"
        variant="outline"
        aria-label={`Open ${d.name} version ${d.version}`}
        onClick={onOpen}
      >
        Open
      </Button>
      <a
        className="icon-button"
        href={contentUrl(d)}
        download={d.name}
        aria-label={`Download ${d.name} version ${d.version}`}
      >
        <Download size={14} />
      </a>
    </div>
  );
}

/** #159: the files agents handed over, newest version first, older ones folded under it. */
export function DeliverableList({
  items,
  onDecided,
}: {
  items: Deliverable[];
  onDecided: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = items.find((d) => d.id === openId);
  const names = [...new Set(items.map((d) => d.name))];
  return (
    <>
      <ul className="flex flex-col gap-2">
        {names.map((name) => {
          const [first, ...older] = items.filter((d) => d.name === name);
          return (
            <li key={name} className="rounded-md bg-panel-2 p-3">
              <Row item={first!} onOpen={() => setOpenId(first!.id)} />
              {older.length > 0 && (
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer text-xs text-muted">
                    {older.length} older {older.length === 1 ? 'version' : 'versions'}
                  </summary>
                  <div className="mt-2 flex flex-col gap-2">
                    {older.map((d) => (
                      <Row key={d.id} item={d} onOpen={() => setOpenId(d.id)} />
                    ))}
                  </div>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {open && (
        <DeliverableDialog
          key={open.id}
          item={open}
          onClose={() => setOpenId(null)}
          onDecided={onDecided}
        />
      )}
    </>
  );
}
