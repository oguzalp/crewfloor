'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { PanelLeftClose, PanelLeftOpen, Radio } from 'lucide-react';
import { cn } from '../ui/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { runnerOnline } from './lib/format';
import { LogoMark } from './logo';
import { setShellPref, useShellPrefs } from './lib/shell-prefs';
import { sectionGroups, sections } from './sections';
import { useWorkspace } from './workspace';

/** Shows a tooltip only while the rail is icons-only; expanded, the label is visible. */
function Tip({
  show,
  label,
  children,
}: {
  show: boolean;
  label: string;
  children: React.ReactNode;
}) {
  if (!show) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Left navigation (#189): icons only (64px) or icons with labels in groups
 * (232px). The choice is remembered; ⌘\ / Ctrl+\ toggles it. Below 1100px it
 * always stays icons-only (56px).
 */
export function Rail() {
  const pathname = usePathname();
  const { snapshot, now } = useWorkspace();
  const { railExpanded } = useShellPrefs();
  const online = runnerOnline(snapshot.settings.runner, now);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setShellPref({ railExpanded: !railExpanded });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [railExpanded]);
  const wide = railExpanded;
  const label = cn('hidden truncate', wide && 'min-[1100px]:inline');
  const item = cn(
    'flex h-9 shrink-0 items-center gap-3 rounded-control text-muted hover:bg-panel-2 hover:text-text',
    wide
      ? 'w-9 justify-center min-[1100px]:w-full min-[1100px]:justify-start min-[1100px]:px-2.5'
      : 'w-9 justify-center',
  );
  return (
    <TooltipProvider>
      <aside
        aria-label="Main navigation"
        data-expanded={wide || undefined}
        className={cn(
          'flex h-full w-14 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-panel py-3 transition-[width] duration-150 min-[1100px]:w-(--rail-width)',
          wide
            ? 'items-center min-[1100px]:w-[232px] min-[1100px]:items-stretch min-[1100px]:px-3'
            : 'items-center',
        )}
      >
        <Link
          href="/office"
          aria-label="Crewfloor home"
          className={cn(item, 'mb-2 hover:bg-transparent')}
        >
          <LogoMark size={28} />
          <span className={cn(label, 'text-md font-semibold text-text')}>Crewfloor</span>
        </Link>
        {sectionGroups.map((group) => (
          <nav
            key={group}
            aria-label={group}
            className="flex flex-col items-center gap-1 min-[1100px]:items-stretch"
          >
            <span className={cn(label, 'px-2.5 pt-2 pb-1 text-xs font-medium text-faint')}>
              {group}
            </span>
            {sections
              .filter((s) => s.group === group)
              .map((section) => {
                const active = pathname?.startsWith(section.href);
                return (
                  <Tip key={section.href} show={!wide} label={section.label}>
                    <Link
                      href={section.href}
                      aria-label={section.label}
                      aria-current={active ? 'page' : undefined}
                      className={cn(item, active && 'bg-panel-2 text-accent hover:text-accent')}
                    >
                      <section.icon size={18} className="shrink-0" />
                      <span className={cn(label, 'text-label')}>{section.label}</span>
                    </Link>
                  </Tip>
                );
              })}
          </nav>
        ))}
        <div className="mt-auto flex flex-col items-center gap-1 pt-2 min-[1100px]:items-stretch">
          <Tip show={!wide} label={online ? 'Host runner connected' : 'Host runner offline'}>
            <span className={cn(item, 'hover:bg-transparent', online && 'text-accent')}>
              <Radio size={16} className="shrink-0" />
              <span className={cn(label, 'text-sm')}>
                {online ? 'Runner connected' : 'Runner offline'}
              </span>
            </span>
          </Tip>
          <Tip show={!wide} label="Expand sidebar (⌘\)">
            <button
              type="button"
              aria-label={wide ? 'Collapse sidebar' : 'Expand sidebar'}
              aria-expanded={wide}
              className={cn(item, 'hidden min-[1100px]:flex')}
              onClick={() => setShellPref({ railExpanded: !wide })}
            >
              {wide ? (
                <PanelLeftClose size={16} className="shrink-0" />
              ) : (
                <PanelLeftOpen size={16} className="shrink-0" />
              )}
              <span className={cn(label, 'text-sm')}>Collapse</span>
            </button>
          </Tip>
        </div>
      </aside>
    </TooltipProvider>
  );
}
