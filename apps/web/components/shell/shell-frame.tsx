'use client';
import { Suspense } from 'react';
import { Check, X } from 'lucide-react';
import { Drawer } from '../ui/drawer';
import { ResizeHandle, useSavedWidth } from '../ui/resize-handle';
import { sidePanelBounds } from '../ui/resize-width';
import { AgentEditor, type AgentRow } from '../agents/agent-editor';
import { LaunchDialog } from '../runs/launch-dialog';
import { TaskHost } from '../tasks/task-host';
import { CommandPalette } from './command-palette';
import { DemoBanner } from './demo-banner';
import { Boot, Login } from './login';
import { Notifier } from './notifier';
import { Rail } from './rail';
import { SidePanel } from './side-panel';
import { TopBar } from './top-bar';
import { useOnRunPage, usePanelOpen } from './lib/shell-prefs';
import { useWorkspace } from './workspace';

export function ShellFrame({ children }: { children: React.ReactNode }) {
  const {
    auth,
    error,
    setError,
    notice,
    panelDrawerOpen,
    setPanelDrawerOpen,
    agentEditor,
    setAgentEditor,
  } = useWorkspace();
  const panelOpen = usePanelOpen();
  const onRun = useOnRunPage();
  const sideWidth = useSavedWidth('side-panel');

  if (auth === null) return <Boot error={error} />;
  if (!auth) return <Login />;

  return (
    <div className="flex h-screen bg-bg text-text">
      <Rail />
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <TopBar />
        {error && (
          <div className="flex items-center justify-between border-b border-line bg-status-stopped/10 px-4 py-2 text-sm">
            <span role="alert">{error}</span>
            <button aria-label="Dismiss error" onClick={() => setError('')}>
              <X size={16} />
            </button>
          </div>
        )}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
          {!onRun && (
            <aside
              aria-label="Side panel"
              style={
                sideWidth
                  ? { width: `clamp(300px, ${sideWidth}px, calc(100vw - 544px))` }
                  : undefined
              }
              className={`relative hidden w-(--side-width) shrink-0 border-l border-line bg-panel ${panelOpen ? 'min-[1100px]:block' : ''}`}
            >
              <ResizeHandle
                resizeKey="side-panel"
                label="Resize side panel"
                bounds={() => sidePanelBounds(window.innerWidth)}
              />
              <div className="h-full overflow-y-auto">
                <SidePanel />
              </div>
            </aside>
          )}
        </div>
      </div>
      <Drawer open={panelDrawerOpen && !onRun} onOpenChange={setPanelDrawerOpen} title="Side panel">
        <SidePanel />
      </Drawer>
      <Notifier />
      <CommandPalette />
      {/* It reads the address, which needs a Suspense boundary. */}
      <Suspense>
        <TaskHost />
      </Suspense>
      <LaunchDialog />
      {agentEditor && (
        <AgentEditor
          agent={agentEditor.agent as AgentRow | null}
          onClose={() => setAgentEditor(null)}
        />
      )}
      {notice && (
        <div
          className="fixed bottom-4 right-4 flex items-center gap-2 rounded-card bg-panel-2 px-4 py-2 text-sm shadow-lg"
          role="status"
        >
          <Check size={16} /> {notice}
        </div>
      )}
    </div>
  );
}
