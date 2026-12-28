'use client';
import { SidePanel, type PanelExtra } from '../shell/side-panel';
import { ResizeHandle, useSavedWidth } from '../ui/resize-handle';

const MIN = 320;
/** What the conversation keeps beside the pane. */
const CHAT = 420;

/** The shell's side panel on a run's page, with the run's own tabs first (#223). */
export function RunPane({ extra }: { extra: PanelExtra[] }) {
  const width = useSavedWidth('run-panel');
  return (
    <aside
      aria-label="Side panel"
      className="run-pane"
      style={width ? { width: Math.max(MIN, width) } : undefined}
    >
      <ResizeHandle
        resizeKey="run-panel"
        label="Resize side panel"
        bounds={() => ({ min: MIN, max: Math.max(MIN, window.innerWidth - 56 - CHAT) })}
      />
      <div className="run-pane-scroll">
        <SidePanel extra={extra} />
      </div>
    </aside>
  );
}
