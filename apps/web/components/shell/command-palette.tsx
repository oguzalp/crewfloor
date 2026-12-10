'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Command } from 'cmdk';
import { ArrowRight, Bell, Play } from 'lucide-react';
import { Dialog } from '../ui/dialog';
import { sections } from './sections';
import { useOpenApprovals } from './side-panel';
import { useWorkspace } from './workspace';

export function CommandPalette() {
  const { paletteOpen: open, setPaletteOpen: setOpen, openLaunch } = useWorkspace();
  const router = useRouter();
  const openApprovals = useOpenApprovals();

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setOpen(!open);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, setOpen]);

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Command palette"
      description="Jump to a section or start something new."
    >
      <Command className="command-palette">
        <Command.Input placeholder="What would you like to do?" />
        <Command.List>
          <Command.Empty>No matching commands.</Command.Empty>
          {sections.map((section) => (
            <Command.Item
              key={section.href}
              onSelect={() => {
                setOpen(false);
                router.push(section.href);
              }}
            >
              <section.icon size={16} />
              <span>Go to {section.label}</span>
              <ArrowRight size={13} />
            </Command.Item>
          ))}
          <Command.Item
            onSelect={() => {
              setOpen(false);
              openLaunch();
            }}
          >
            <Play size={16} /> Launch an agent
          </Command.Item>
          <Command.Item
            onSelect={() => {
              setOpen(false);
              openApprovals();
            }}
          >
            <Bell size={16} /> Open approvals
          </Command.Item>
        </Command.List>
      </Command>
    </Dialog>
  );
}
