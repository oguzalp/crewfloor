'use client';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { healthDot, healthLabel, type OfficeServer } from '../mcp/mcp-format';
import { cn } from '../ui/utils';
import type { Zone } from './layout';
import type { OfficeAgent } from './model';
import type { OfficeScene } from './scene';

/**
 * Department chips; choosing one focuses its zone, choosing it again resets the view. A zone with
 * agents the scene has no desk for says so ("+3 in list view").
 */
export function DepartmentChips({
  zones,
  offFloor = [],
  focused,
  onFocus,
}: {
  zones: Zone[];
  offFloor?: OfficeAgent[];
  focused: string | null;
  onFocus: (zone: Zone | null) => void;
}) {
  return (
    <div className="office-overlay top-3.5 right-3.5 left-3.5 flex gap-1.5 overflow-x-auto">
      {zones
        .filter((z) => z.kind === 'department')
        .map((zone) => (
          <button
            key={zone.id}
            type="button"
            aria-pressed={focused === zone.id}
            className={cn('office-chip', (!focused || focused === zone.id) && 'on')}
            onClick={() => onFocus(focused === zone.id ? null : zone)}
          >
            <i className="size-2 rounded-[3px]" style={{ background: zone.color }} />
            {zone.name}
            {offFloor.some((a) => a.zoneId === zone.id) && (
              <span className="text-muted">
                +{offFloor.filter((a) => a.zoneId === zone.id).length} in list view
              </span>
            )}
          </button>
        ))}
    </div>
  );
}

/** MCP servers that are on, with their health; one lights up while a tool event for it arrived in the last 60 s. */
export function McpStrip({ servers, active }: { servers: OfficeServer[]; active: string[] }) {
  if (!servers.length) return null;
  return (
    <div className="office-overlay office-strip top-14 left-3.5" aria-label="MCP servers">
      <span className="office-strip-label">MCP</span>
      {servers.map(({ name, health }) => (
        <span key={name} className={cn('office-mcp', active.includes(name) && 'hot')}>
          <i
            role="img"
            aria-label={`Health: ${healthLabel[health]}`}
            title={healthLabel[health]}
            className={healthDot[health]}
          />
          {name}
        </span>
      ))}
    </div>
  );
}

const legend = [
  ['var(--status-working)', 'Working'],
  ['var(--status-tool)', 'Using a tool'],
  ['var(--status-waiting)', 'Awaiting approval'],
  ['var(--status-stopped)', 'Stopped · budget limit · error'],
  ['var(--status-done)', 'Done'],
  ['var(--status-paused)', 'Paused'],
  ['var(--status-idle)', 'Idle'],
];

export function Legend() {
  return (
    <div className="office-overlay office-legend bottom-3.5 left-3.5" aria-label="Status colors">
      {legend.map(([color, text]) => (
        <span key={text}>
          <i style={{ background: color }} />
          {text}
        </span>
      ))}
    </div>
  );
}

export function CameraButtons({
  onReset,
  onZoom,
}: {
  onReset: () => void;
  onZoom: (factor: number) => void;
}) {
  const buttons = [
    { label: 'Reset view', icon: RotateCcw, run: onReset },
    { label: 'Zoom in', icon: Plus, run: () => onZoom(1.2) },
    { label: 'Zoom out', icon: Minus, run: () => onZoom(1 / 1.2) },
  ];
  return (
    <div className="office-overlay right-3.5 bottom-3.5 flex flex-col gap-1.5">
      {buttons.map(({ label, icon: Icon, run }) => (
        <button
          key={label}
          type="button"
          className="office-chip"
          aria-label={label}
          title={label}
          onClick={run}
        >
          <Icon size={14} />
        </button>
      ))}
    </div>
  );
}

/** `?bench=60` only: fps, frame-time median and p95, and draw calls of the last frames. */
export function BenchOverlay({ scene }: { scene: OfficeScene }) {
  const [stats, setStats] = useState(scene.stats());
  useEffect(() => {
    const timer = setInterval(() => setStats(scene.stats()), 500);
    return () => clearInterval(timer);
  }, [scene]);
  return (
    <div
      role="status"
      aria-label="Benchmark"
      className="office-overlay office-chip top-14 right-3.5 font-mono tabular-nums"
    >
      {stats
        ? `${stats.fps.toFixed(0)} fps · median ${stats.median.toFixed(1)} ms · p95 ${stats.p95.toFixed(1)} ms · ${stats.calls} calls`
        : 'Waiting for frames'}
    </div>
  );
}
