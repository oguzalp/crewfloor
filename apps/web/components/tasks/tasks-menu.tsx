'use client';
import { Menu } from '@base-ui/react/menu';
import { Archive, Download, Ellipsis, ListOrdered } from 'lucide-react';

export type TasksAction = 'import' | 'backlog' | 'archived';
const items = [
  ['import', 'Import tasks', Download],
  ['backlog', 'Run backlog', ListOrdered],
  ['archived', 'Archived tasks', Archive],
] as const;

/** The less common actions of the Tasks page, so its header stays one line. */
export function TasksMenu({ onPick }: { onPick: (action: TasksAction) => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="button button-outline button-icon"
        aria-label="More actions"
        title="More actions"
      >
        <Ellipsis size={16} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={6} className="menu-layer">
          <Menu.Popup className="menu">
            {items.map(([action, name, Icon]) => (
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
