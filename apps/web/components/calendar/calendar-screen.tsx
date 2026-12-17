'use client';
import { useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Clock3, Plus, ShieldCheck, X } from 'lucide-react';
import { heldBy } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Empty, PanelHeading, StatusBadge } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { RunTable } from '../runs/run-table';
import { readKillSwitch } from '../shell/lib/kill-switch';
import { ScheduleDialog } from './schedule-dialog';
import {
  addDays,
  calendarItems,
  stepAnchor,
  visibleDays,
  type CalendarView,
} from './calendar-model';
import { CalendarGrid, tintFor } from './calendar-grid';
import { AgendaList, DayList } from './calendar-list';
import { findProject } from '../shell/lib/snapshot';

const VIEWS: CalendarView[] = ['day', 'week', 'month', 'agenda'];

export function CalendarScreen() {
  const { snapshot, act, request, now } = useWorkspace();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [view, setView] = useState<CalendarView>('week');
  const [anchor, setAnchor] = useState(() => new Date(now));
  const days = visibleDays(anchor, view);
  const items = calendarItems(snapshot, days[0], addDays(days.at(-1)!, 1), new Date(now));
  const step = (direction: number) => setAnchor((a) => stepAnchor(a, view, direction));
  const grid = {
    days,
    items,
    tint: tintFor(snapshot.agents, snapshot.departments),
    today: new Date(now),
  };
  const scheduledRuns = snapshot.runs.filter((r) => r.scheduleId);
  const projectName = (id: string) => findProject(snapshot, id)?.name || 'Project';
  const killSwitch = readKillSwitch(snapshot.settings);
  /** Why the switch holds this schedule, or '' when it is free (preset launches: only `all`). */
  const heldReason = (schedule: Record<string, any>) => {
    const agent = snapshot.agents.find((a) => a.id === schedule.data.launch?.agentId);
    const holder = heldBy(killSwitch, { agentId: agent?.id, departmentId: agent?.departmentId });
    if (holder === 'all') return 'Held: queue paused';
    if (holder === 'department')
      return `Held: ${snapshot.departments.find((d) => d.id === agent?.departmentId)?.name} paused`;
    if (holder === 'agent') return `Held: ${agent?.name} paused`;
    return '';
  };

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-medium">Calendar</h1>
        <Button onClick={() => setDialogOpen(true)}>
          <Plus size={14} /> New schedule
        </Button>
      </div>
      {killSwitch.all && (
        <div className="alert" role="note">
          Queue paused: schedules do not start runs until you resume.
        </div>
      )}
      <section className="panel" aria-label="Calendar">
        <PanelHeading
          title={
            view === 'agenda'
              ? new Intl.DateTimeFormat([], { dateStyle: 'medium' }).formatRange(
                  days[0],
                  days.at(-1)!,
                )
              : anchor.toLocaleDateString([], { month: 'long', year: 'numeric' })
          }
          right={
            <div className="flex flex-wrap items-center justify-end gap-1">
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Previous ${view}`}
                onClick={() => step(-1)}
              >
                <ChevronLeft size={14} />
              </Button>
              <Button variant="outline" size="sm" onClick={() => setAnchor(new Date(now))}>
                Today
              </Button>
              <Button variant="ghost" size="sm" aria-label={`Next ${view}`} onClick={() => step(1)}>
                <ChevronRight size={14} />
              </Button>
              {VIEWS.map((v) => (
                <Button
                  key={v}
                  variant={view === v ? 'default' : 'outline'}
                  size="sm"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                >
                  {v[0].toUpperCase() + v.slice(1)}
                </Button>
              ))}
            </div>
          }
        />
        {view === 'day' ? (
          <DayList {...grid} />
        ) : view === 'agenda' ? (
          <AgendaList {...grid} />
        ) : (
          <CalendarGrid view={view} anchor={anchor} {...grid} />
        )}
        <div className="panel-footer">
          Solid: runs and one-time schedules. Dashed: recurring schedules, next 30 days.
        </div>
      </section>
      <section className="panel">
        <PanelHeading
          title="Scheduled work"
          count={snapshot.schedules.length}
          right={<span className="subtle">Browser time zone default</span>}
        />
        {snapshot.schedules.length ? (
          <div className="schedule-list">
            {snapshot.schedules.map((s) => (
              <div className="schedule-row" key={s.id} id={`schedule-${s.id}`}>
                <span className="schedule-symbol">
                  <Clock3 size={20} />
                </span>
                <div>
                  <h3>
                    {s.name}
                    {s.data.taskTemplate && (
                      <span className="subtle"> · Routine{s.confirm ? ', asks first' : ''}</span>
                    )}
                  </h3>
                  <p>
                    {s.data.kind === 'cron' ? s.data.cron : 'One-time'} · {s.data.timezone}
                  </p>
                </div>
                <div className="schedule-next">
                  <small>Next execution</small>
                  {!s.enabled && s.disabledReason ? (
                    // #15: Crewfloor turned it off; Enable clears the reason.
                    <span className="schedule-off-reason">Turned off: {s.disabledReason}</span>
                  ) : (
                    <span>
                      {!s.enabled
                        ? 'Paused / finished'
                        : heldReason(s) || new Date(s.nextAt).toLocaleString()}
                    </span>
                  )}
                </div>
                <StatusBadge status={s.enabled ? 'running' : 'paused'} />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void act(() => request(`/schedules/${s.id}`, { enabled: !s.enabled }, 'PATCH'))
                  }
                >
                  {s.enabled ? 'Pause' : 'Enable'}
                </Button>
                <button
                  aria-label={`Delete ${s.name}`}
                  className="icon-button"
                  onClick={() => void act(() => request(`/schedules/${s.id}`, {}, 'DELETE'))}
                >
                  <X size={16} />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <Empty
            icon={Clock3}
            title="Put recurring work on your calendar"
            description="Schedule a daily review or a one-time task. Your Mac and host runner need to be available to execute it."
            action={
              <Button variant="outline" onClick={() => setDialogOpen(true)}>
                Create your first schedule <ArrowRight size={14} />
              </Button>
            }
          />
        )}
        <div className="panel-footer">
          <ShieldCheck size={14} /> Scheduled work uses the same approval policy. After downtime,
          only the latest missed occurrence runs; the others are skipped.
        </div>
        {scheduledRuns.length > 0 && <RunTable runs={scheduledRuns} projectName={projectName} />}
      </section>
      <ScheduleDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </div>
  );
}
