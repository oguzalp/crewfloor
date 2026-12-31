'use client';
import { Menu } from '@base-ui/react/menu';
import { Ban, Ellipsis, Pencil, Star, Terminal, Trash2 } from 'lucide-react';
import type { Runner } from '@crewfloor/shared';
import { canDeleteRunner } from './runners';

export type RunnerAction = 'edit' | 'setup' | 'default' | 'revoke' | 'delete';
const items = [
  ['edit', 'Edit', Pencil, () => true],
  ['setup', 'New setup command', Terminal, (r: Runner) => r.canSetUp],
  ['default', 'Make default', Star, (r: Runner) => !r.isDefault && !r.revokedAt],
  ['revoke', 'Revoke', Ban, (r: Runner) => !r.isDefault && !r.revokedAt],
  ['delete', 'Delete', Trash2, canDeleteRunner],
] as const;

/** What an admin can do with a runner; only what the API accepts for this one. */
export function RunnerMenu({
  runner,
  onPick,
}: {
  runner: Runner;
  onPick: (action: RunnerAction) => void;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="button button-outline button-icon"
        aria-label={`Actions for ${runner.name}`}
      >
        <Ellipsis size={16} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={6} className="menu-layer">
          <Menu.Popup className="menu">
            {items
              .filter(([, , , offered]) => offered(runner))
              .map(([action, name, Icon]) => (
                <Menu.Item key={action} className="menu-item" onClick={() => onPick(action)}>
                  <Icon size={14} aria-hidden /> {name}
                </Menu.Item>
              ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
