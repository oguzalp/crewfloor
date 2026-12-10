import type { RequestPreview } from '@crewfloor/shared';

// Patch headers and context lines (Codex `apply_patch`) stay muted; Edit diffs are all +/-.
const diffLineClass = (line: string) =>
  line.startsWith('+')
    ? 'text-status-done'
    : line.startsWith('-')
      ? 'text-status-stopped'
      : 'text-muted';

/**
 * A request preview: the path or title in mono, then the command, the file head or the diff with
 * removed lines red and added lines green. Shared by the approval card and session tool chips.
 */
export function RequestPreviewView({ preview }: { preview: RequestPreview }) {
  return (
    <div className="my-2 flex flex-col gap-1">
      {preview.kind !== 'command' && <small className="font-mono text-xs">{preview.title}</small>}
      {preview.body && (
        <pre className="max-h-60 overflow-auto rounded-control bg-bg p-2 font-mono text-xs">
          {preview.kind === 'diff'
            ? preview.body.split('\n').map((line, i) => (
                <div key={i} className={diffLineClass(line)}>
                  {line}
                </div>
              ))
            : preview.body}
        </pre>
      )}
      {preview.cwd && <small className="font-mono text-xs text-faint">in {preview.cwd}</small>}
      {preview.reason && <small className="text-xs text-muted">{preview.reason}</small>}
    </div>
  );
}
