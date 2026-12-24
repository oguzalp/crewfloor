'use client';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;

/** A new (#158) or cloned (#7) project whose folder is not there yet: nothing to set, only wait, retry or remove. */
export function FolderRow({ project: p, runner }: { project: Row; runner?: string }) {
  const { act, request, loading } = useWorkspace();
  const failed = p.folderStatus === 'failed';
  return (
    <tr aria-label={p.name}>
      <td className="w-full max-w-0">
        <strong className="block truncate text-sm">
          {p.name}{' '}
          <span className={`text-xs font-normal ${failed ? 'text-status-stopped' : 'text-muted'}`}>
            {failed ? 'Failed' : p.cloneUrl ? 'Cloning…' : 'Making its folder…'}
          </span>
        </strong>
        <code className="block truncate text-xs text-faint">{p.path}</code>
        {p.cloneUrl && <code className="block truncate text-xs text-faint">{p.cloneUrl}</code>}
        {failed && <p className="text-xs whitespace-normal">{p.folderError}</p>}
      </td>
      <td className="nowrap">{runner}</td>
      <td colSpan={2} />
      <td className="nowrap text-right">
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          aria-label={`Retry ${p.name}`}
          onClick={() =>
            void act(() => request(`/projects/${p.id}/create-folder`, {}), 'Asked the runner again')
          }
        >
          Retry
        </Button>{' '}
        <Button
          size="sm"
          variant="ghost"
          disabled={loading}
          aria-label={`Remove ${p.name}`}
          onClick={() => {
            if (!confirm(`Remove ${p.name} from Crewfloor? No folder is deleted.`)) return;
            void act(() => request(`/projects/${p.id}`, undefined, 'DELETE'), `${p.name} removed`);
          }}
        >
          Remove
        </Button>
      </td>
    </tr>
  );
}
