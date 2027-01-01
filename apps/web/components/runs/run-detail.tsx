'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { parseDiff } from '@crewfloor/shared';
import { usePanelOpen } from '../shell/lib/shell-prefs';
import { useOpenPanelTab } from '../shell/side-panel';
import { useWorkspace } from '../shell/workspace';
import { Segmented } from '../ui/segmented';
import { RunChanges } from './run-changes';
import { RunComposer } from './run-composer';
import { RunConversation } from './run-conversation';
import { RunFilesContext } from './run-files';
import { RunImagesProvider } from './run-images';
import { RunHeader } from './run-header';
import { RunInfo } from './run-info';
import { RunPane } from './run-pane';
import { useRun, type RunDetails } from './use-run';

/** A run's page: its conversation, with its changes, approvals and details beside it (#223). */
export function RunDetail({ id }: { id: string }) {
  const { details, missing, reload, loadOlder } = useRun(id);
  if (missing)
    return (
      <div className="empty-state">
        <p>This run does not exist (or was deleted).</p>
        <Link className="text-accent hover:underline" href="/runs">
          Back to runs
        </Link>
      </div>
    );
  if (!details)
    return (
      <div className="empty-state">
        <Loader2 className="spin" />
      </div>
    );
  return <RunPage key={id} details={details} reload={reload} loadOlder={loadOlder} />;
}

function RunPage({
  details,
  reload,
  loadOlder,
}: {
  details: RunDetails;
  reload: () => void;
  loadOlder: () => Promise<void>;
}) {
  const { run, events, newerRunId } = details;
  const { panelDrawerOpen, setPanelDrawerOpen } = useWorkspace();
  const panelOpen = usePanelOpen();
  const openTab = useOpenPanelTab();
  const [focus, setFocus] = useState<string | null>(null);
  const diff: string = events.filter((e) => e.type === 'artifact').at(-1)?.data.text ?? '';
  const paths = useMemo(() => (parseDiff(diff) ?? []).map((f) => f.path), [diff]);
  // In one pane the side shows instead of the conversation; elsewhere it would open as a drawer.
  useEffect(() => () => setPanelDrawerOpen(false), [setPanelDrawerOpen]);

  const changes = `Changes${paths.length ? ` (${paths.length})` : ''}`;
  const files = {
    paths,
    open: (path?: string) => {
      setFocus(path ?? null);
      openTab('changes');
    },
  };
  return (
    <div
      className="run-page"
      data-view={panelDrawerOpen ? 'side' : 'chat'}
      data-panel={panelOpen ? 'open' : 'closed'}
    >
      <div className="run-view">
        <Segmented
          label="View"
          options={[
            { value: 'chat', label: 'Conversation' },
            { value: 'side', label: changes },
          ]}
          value={panelDrawerOpen ? 'side' : 'chat'}
          onChange={(v) => (v === 'side' ? files.open() : setPanelDrawerOpen(false))}
        />
      </div>
      <div className="run-main">
        <RunHeader run={run} />
        <RunFilesContext.Provider value={files}>
          <RunImagesProvider images={details.images}>
            <RunConversation details={details} loadOlder={loadOlder} reload={reload} />
          </RunImagesProvider>
        </RunFilesContext.Provider>
        <RunComposer details={details} reload={reload} />
      </div>
      <RunPane
        extra={[
          {
            value: 'changes',
            label: changes,
            content: (
              <RunChanges
                run={run}
                events={events}
                newerRunId={newerRunId ?? null}
                focus={focus}
                onFocused={() => setFocus(null)}
              />
            ),
          },
          { value: 'details', label: 'Details', content: <RunInfo details={details} /> },
        ]}
      />
    </div>
  );
}
