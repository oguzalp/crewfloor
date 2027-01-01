'use client';
import { useState } from 'react';
import { ChevronRight, FileDiff, Loader2, X } from 'lucide-react';
import { RequestPreviewView } from '../shell/request-preview-view';
import { cn } from '../ui/utils';
import { changedFile, useRunFiles } from './run-files';
import { RunImages } from './run-images';
import type { ToolCall } from './tool-calls';
import { groupLabel, shortTarget, took, verbs } from './tool-labels';

/** A failed command is what a reader looks for, so it opens by itself; any other failure is marked. */
const opens = (c: ToolCall) => c.kind === 'command' && c.state === 'failed';

function CallState({ call }: { call: ToolCall }) {
  if (call.state === 'running') return <Loader2 size={12} className="animate-spin" />;
  if (call.state === 'failed') return <span className="tool-failed">failed</span>;
  if (call.state === 'unknown') return <span>no result</span>;
  const time = took(call.startedAt, call.endedAt);
  return time ? <span>{time}</span> : null;
}

/** One call: what it did to what; open, the input worth reading and its output. */
function Call({ call, root }: { call: ToolCall; root?: string | null }) {
  const [chosen, setOpen] = useState<boolean | null>(null);
  const open = chosen ?? opens(call);
  const { paths, open: openFile } = useRunFiles();
  // An edit is read best in the file's diff; one that is not in the changes opens here.
  const changed =
    call.kind === 'edit' && call.state === 'done'
      ? call.files.map((f) => changedFile(paths, f)).find(Boolean)
      : undefined;
  const target = shortTarget(call.target, root);
  // One line of command is already the row's own text.
  const whole = call.preview?.kind === 'command' && call.preview.body.trim() === target;
  return (
    <>
      <button
        type="button"
        className="tool-call"
        aria-expanded={changed ? undefined : open}
        title={changed && 'Show in Changes'}
        onClick={() => (changed ? openFile(changed) : setOpen(!open))}
      >
        {changed ? (
          <FileDiff size={12} className="shrink-0" />
        ) : (
          <ChevronRight size={12} className={cn('tool-chevron', open && 'open')} />
        )}
        <span className="shrink-0">{verbs[call.kind]}</span>
        <code title={call.target}>{target}</code>
        <small>
          <CallState call={call} />
        </small>
      </button>
      {open && (
        <div className="tool-body">
          {call.preview && !whole && <RequestPreviewView preview={call.preview} />}
          {call.notes && <pre>{call.notes}</pre>}
          {call.state !== 'running' && (call.output.trim() || !call.images.length) && (
            <pre>{call.output.trim() || 'No output.'}</pre>
          )}
        </div>
      )}
    </>
  );
}

/** A stretch of tool calls: one line, then a line per call, then a call's output (#221). */
export function ToolGroup({ calls, root }: { calls: ToolCall[]; root?: string | null }) {
  const [chosen, setOpen] = useState<boolean | null>(null);
  const failed = calls.some((c) => c.state === 'failed');
  const open = chosen ?? calls.some(opens);
  const last = calls.at(-1)!;
  const images = calls.flatMap((c) => c.images);
  const time = took(calls[0].startedAt, last.endedAt);
  if (calls.length === 1)
    return (
      <div className="tool-group">
        <Call call={last} root={root} />
        <RunImages images={images} />
      </div>
    );
  return (
    <div className="tool-group">
      <button
        type="button"
        className="tool-call"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight size={14} className={cn('tool-chevron', open && 'open')} />
        <span className="min-w-0 truncate">{groupLabel(calls)}</span>
        {failed && <X size={14} className="tool-failed shrink-0" aria-label="with a failure" />}
        {time && <small>{time}</small>}
      </button>
      {open && (
        <ul>
          {calls.map((c) => (
            <li key={c.id}>
              <Call call={c} root={root} />
            </li>
          ))}
        </ul>
      )}
      <RunImages images={images} />
    </div>
  );
}
