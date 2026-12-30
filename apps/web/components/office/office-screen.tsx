'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { officeServers, type McpServerRow, type OfficeServer } from '../mcp/mcp-format';
import { useOpenApprovals } from '../shell/side-panel';
import type { EventRow } from '../shell/lib/event-stream';
import { useWorkspace } from '../shell/workspace';
import { Button } from '../ui/button';
import { useDismissedFailures } from './dismissed-failures';
import { lightingAt, useLightsMode, type Lighting } from './office-lights';
import { officeModel, type OfficeModel } from './model';
import { OfficeLabels } from './office-labels';
import { OfficeList, type OfficeActions } from './office-list';
import { BenchOverlay, CameraButtons, DepartmentChips, Legend, McpStrip } from './office-overlays';
import { useOfficeView } from './office-view';
import type { OfficeScene } from './scene';
import { useShowGuests } from './show-guests';
import { useBench } from './use-bench';

/** Loads three.js only here (code-split, client-only) and disposes the scene on unmount. */
function useOfficeScene(onSelect: (agentId: string) => void, onFailed: () => void) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<OfficeScene | null>(null);
  const callbacks = useRef({ onSelect, onFailed });
  useEffect(() => {
    callbacks.current = { onSelect, onFailed };
  }, [onSelect, onFailed]);
  useEffect(() => {
    let cancelled = false;
    let created: OfficeScene | undefined;
    import('./scene')
      .then(({ createOfficeScene }) => {
        if (cancelled || !canvasRef.current || !overlayRef.current) return;
        created = createOfficeScene(canvasRef.current, overlayRef.current, (id) =>
          callbacks.current.onSelect(id),
        );
        setScene(created);
      })
      // No WebGL context (or the chunk failed to load): the screen falls back to List.
      .catch(() => !cancelled && callbacks.current.onFailed());
    return () => {
      cancelled = true;
      created?.dispose();
    };
  }, []);
  return { canvasRef, overlayRef, scene };
}

export function OfficeScreen() {
  const workspace = useWorkspace();
  const { selectAgent, selectedAgentId } = workspace;
  const bench = useBench();
  const {
    snapshot,
    events: activity,
    now,
  } = bench ?? {
    snapshot: workspace.snapshot,
    events: workspace.activity,
    now: workspace.now,
  };
  const openApprovals = useOpenApprovals();
  const router = useRouter();
  const [showGuests] = useShowGuests();
  const [view, setView] = useOfficeView();
  const [failed, setFailed] = useState(false);
  const [dismissed, dismiss] = useDismissedFailures();
  const [lightsMode, setLightsMode] = useLightsMode();
  const model = useMemo(
    () => officeModel({ snapshot, events: activity, now, showGuests, dismissed }),
    [snapshot, activity, now, showGuests, dismissed],
  );
  /** Opening an agent dismisses its red failure ring. */
  const openAgent = (agentId: string) => {
    const failedRunId = model.agents.find((a) => a.id === agentId)?.failedRunId;
    if (failedRunId) dismiss(failedRunId);
    selectAgent(agentId);
  };
  const actions: OfficeActions = {
    selectedId: selectedAgentId,
    onSelect: (agent) => (agent.selectable ? openAgent(agent.id) : router.push('/runs')),
    onApprovals: openApprovals,
    onGuest: () => router.push('/sessions'),
  };
  const shown = failed ? 'list' : view;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-end gap-2 border-b border-line px-3 py-2">
        {failed && (
          <p role="status" className="mr-auto text-sm text-muted">
            The 3D office could not start: this browser did not provide a WebGL context.
          </p>
        )}
        {shown === '3d' && (
          <div role="group" aria-label="Office lights" className="mr-2 flex gap-1">
            {(['auto', 'day', 'night'] as const).map((mode) => (
              <Button
                key={mode}
                variant={lightsMode === mode ? 'default' : 'outline'}
                size="sm"
                aria-pressed={lightsMode === mode}
                onClick={() => setLightsMode(mode)}
              >
                {mode[0].toUpperCase() + mode.slice(1)}
              </Button>
            ))}
          </div>
        )}
        {(['3d', 'list'] as const).map((v) => (
          <Button
            key={v}
            variant={shown === v ? 'default' : 'outline'}
            size="sm"
            aria-pressed={shown === v}
            onClick={() => {
              setFailed(false);
              setView(v);
            }}
          >
            {v === '3d' ? '3D' : 'List'}
          </Button>
        ))}
      </div>
      {shown === '3d' ? (
        <Office3D
          model={model}
          actions={actions}
          activity={activity}
          mcpServers={officeServers(snapshot.mcpServers as McpServerRow[])}
          bench={!!bench}
          // `now` is 0 until the workspace's first tick: wait for it rather than flash night.
          lighting={now ? lightingAt(lightsMode, now) : null}
          onOpen={openAgent}
          onFailed={() => setFailed(true)}
        />
      ) : (
        <OfficeList model={model} {...actions} />
      )}
    </div>
  );
}

function Office3D({
  model,
  actions,
  activity,
  mcpServers,
  bench,
  lighting,
  onOpen,
  onFailed,
}: {
  model: OfficeModel;
  actions: OfficeActions;
  activity: EventRow[];
  mcpServers: OfficeServer[];
  bench: boolean;
  lighting: Lighting | null;
  onOpen: (agentId: string) => void;
  onFailed: () => void;
}) {
  const [focused, setFocused] = useState<string | null>(null);
  const { canvasRef, overlayRef, scene } = useOfficeScene(onOpen, onFailed);
  useEffect(() => scene?.update(model), [scene, model]);
  useEffect(() => scene?.play(activity), [scene, activity]);
  useEffect(() => {
    if (lighting) scene?.setLights(lighting);
  }, [scene, lighting]);

  return (
    <div className="office-stage relative min-h-0 flex-1 overflow-hidden">
      <canvas ref={canvasRef} className="block size-full" aria-label="3D office" />
      <div ref={overlayRef} className="pointer-events-none absolute inset-0 overflow-hidden">
        {scene && <OfficeLabels model={model} focusedZone={focused} {...actions} />}
      </div>
      <DepartmentChips
        zones={model.zones}
        offFloor={model.offFloor}
        focused={focused}
        onFocus={(zone) => {
          setFocused(zone?.id ?? null);
          scene?.focus(zone);
        }}
      />
      <McpStrip servers={mcpServers} active={model.mcpActive} />
      {bench && scene && <BenchOverlay scene={scene} />}
      <Legend />
      <CameraButtons
        onReset={() => {
          setFocused(null);
          scene?.focus(null);
        }}
        onZoom={(factor) => scene?.zoom(factor)}
      />
    </div>
  );
}
