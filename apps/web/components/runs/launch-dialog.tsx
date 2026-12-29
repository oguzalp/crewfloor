'use client';
import { Play } from 'lucide-react';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { goalProjectOfTask } from '../shell/lib/project-scope';
import { LaunchFields } from './launch-fields';
import { launchFromForm } from './launch-body';

/** One Launch dialog for the whole shell, opened through `openLaunch({ taskId?, prompt?, agentId? })`. */
export function LaunchDialog() {
  const { snapshot, launchRequest, closeLaunch, request } = useWorkspace();
  const taskId = launchRequest?.taskId;
  return (
    <FormDialog
      open={!!launchRequest}
      onClose={closeLaunch}
      title="Launch an agent"
      message="Agent queued"
      disabled={!snapshot.projects.length}
      submitLabel={
        <>
          <Play size={14} /> Launch agent
        </>
      }
      onSubmit={async (form) =>
        request('/runs', { ...launchFromForm(form), ...(taskId ? { taskId } : {}) })
      }
    >
      <LaunchFields
        key={JSON.stringify(launchRequest)}
        data={snapshot}
        goalProjectId={goalProjectOfTask(snapshot, taskId)}
        prompt={launchRequest?.prompt}
        agentId={launchRequest?.agentId}
        forTask={!!taskId}
      />
    </FormDialog>
  );
}
