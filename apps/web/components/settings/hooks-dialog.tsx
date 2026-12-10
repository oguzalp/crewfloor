'use client';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;

// Ported from the classic "Connect Claude observation" dialog.
export function HooksDialog({ project, onClose }: { project: Row | null; onClose: () => void }) {
  const { act, error, loading, request } = useWorkspace();
  return (
    <Dialog
      open={!!project}
      onOpenChange={(v) => !v && onClose()}
      title="Connect Claude observation"
      description="Adds project-scoped hooks while preserving your existing configuration."
    >
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {project && (
        <div className="dialog-form">
          <p>
            Enable observation for <strong>{project.name}</strong>. This adds lifecycle hooks to its
            Claude local settings and saves a backup of existing settings. New Claude sessions will
            report activity to your local runner.
          </p>
          <p className="subtle">
            Existing sessions may need to restart before the hooks are loaded. Their controls remain
            in Claude Code.
          </p>
          <Button
            disabled={loading}
            onClick={() =>
              void act(async () => {
                await request(`/projects/${project.id}/observe`, { installHooks: true });
                onClose();
              }, 'Project hook setup queued')
            }
          >
            Enable project observation
          </Button>
        </div>
      )}
    </Dialog>
  );
}
