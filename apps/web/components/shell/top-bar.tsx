'use client';
import { Bell, LogOut, Mic, MicOff, PanelRight, PanelRightClose, Search } from 'lucide-react';
import { setPanelOpen, useOnRunPage, usePanelOpen, useShellPrefs } from './lib/shell-prefs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { cn } from '../ui/utils';
import { noteGroups } from '../notes/note-groups';
import { busy, usd } from './lib/format';
import { ProjectSwitcher } from './project-switcher';
import { useOpenApprovals } from './side-panel';
import { StopAllButton } from './stop-all-button';
import { ThemeToggle } from './theme-toggle';
import { spendTooltip, useTodaySpend } from './use-today-spend';
import { useWorkspace } from './workspace';

export function TopBar() {
  const { snapshot, setPaletteOpen, setPanelDrawerOpen, voice, act, request } = useWorkspace();
  const openApprovals = useOpenApprovals();
  const activeRuns = snapshot.runs.filter((r) => busy(r.status));
  const approvals = snapshot.approvals.length + noteGroups(snapshot.noteSuggestions).length;
  const spend = useTodaySpend();
  const { railExpanded } = useShellPrefs();
  const panelOpen = usePanelOpen();
  // A run's page has room for the panel in smaller windows (globals.css, .run-page).
  const onRun = useOnRunPage();

  return (
    <TooltipProvider>
      <header className="flex h-14 items-center gap-3 overflow-x-clip border-b border-line bg-panel px-4">
        {/* The expanded rail already shows the name at >=1100px. */}
        <span
          className={cn(
            'shrink-0 text-md font-semibold tracking-tight max-[479px]:hidden',
            railExpanded && 'min-[1100px]:hidden',
          )}
        >
          Crewfloor
        </span>
        {/* Shown at every width: the pages take their project from here. */}
        <div className="top-project min-w-0">
          <ProjectSwitcher />
        </div>
        <button
          className="hidden shrink-0 items-center gap-2 rounded-control border border-line px-3 py-1.5 text-sm text-muted min-[480px]:flex"
          onClick={() => setPaletteOpen(true)}
        >
          <Search size={14} /> Search <kbd className="text-xs text-faint">⌘K</kbd>
        </button>
        <span className="hidden shrink-0 items-center gap-1.5 text-sm text-muted min-[900px]:flex">
          <span
            className={cn(
              'size-1.5 rounded-pill bg-faint',
              activeRuns.length && 'bg-status-working',
            )}
          />
          {activeRuns.length} agent{activeRuns.length === 1 ? '' : 's'} working
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              data-testid="today-spend"
              className={cn(
                'hidden shrink-0 font-mono text-sm text-muted min-[900px]:inline',
                spend?.partial && 'text-status-waiting',
              )}
            >
              {spend ? `${spend.partial ? '~' : ''}${usd(spend.totalUsd)}` : '$—'}
            </span>
          </TooltipTrigger>
          <TooltipContent>{spendTooltip(spend)}</TooltipContent>
        </Tooltip>
        <div className="ml-auto flex items-center gap-2 max-[479px]:gap-0">
          <button
            aria-label="Open approvals"
            className="relative flex size-8 items-center justify-center rounded-control text-muted hover:bg-panel-2"
            onClick={openApprovals}
          >
            <Bell size={16} />
            {approvals > 0 && (
              <span className="absolute right-1 top-1 size-2 rounded-pill bg-status-waiting" />
            )}
          </button>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                aria-label="Voice"
                aria-pressed={voice.on}
                className={cn(
                  'flex size-8 items-center justify-center rounded-control text-muted hover:bg-panel-2',
                  voice.on && 'text-accent',
                )}
                onClick={() => voice.setOn(!voice.on)}
              >
                {voice.on ? <Mic size={16} /> : <MicOff size={16} />}
              </button>
            </TooltipTrigger>
            <TooltipContent>
              {voice.on ? 'Voice on: agents speak updates' : 'Voice off: select to hear agents'}
            </TooltipContent>
          </Tooltip>
          <ThemeToggle />
          <button
            aria-label={panelOpen ? 'Hide side panel' : 'Show side panel'}
            aria-pressed={panelOpen}
            title={panelOpen ? 'Hide side panel' : 'Show side panel'}
            className={cn(
              'hidden size-8 items-center justify-center rounded-control text-muted hover:bg-panel-2',
              onRun ? 'min-[920px]:flex' : 'min-[1100px]:flex',
            )}
            onClick={() => setPanelOpen(!panelOpen)}
          >
            {panelOpen ? <PanelRightClose size={16} /> : <PanelRight size={16} />}
          </button>
          <button
            aria-label="Open side panel"
            className={cn(
              'flex size-8 items-center justify-center rounded-control text-muted hover:bg-panel-2',
              onRun ? 'min-[920px]:hidden' : 'min-[1100px]:hidden',
            )}
            onClick={() => setPanelDrawerOpen(true)}
          >
            <PanelRight size={16} />
          </button>
          <StopAllButton />
          {/* act() refreshes after logout; the 401 from /state shows the sign-in screen. */}
          <button
            aria-label="Sign out"
            title="Sign out"
            className="flex size-8 items-center justify-center rounded-control text-muted hover:bg-panel-2"
            onClick={() => void act(() => request('/auth/logout', {}))}
          >
            <LogOut size={16} />
          </button>
        </div>
      </header>
    </TooltipProvider>
  );
}
