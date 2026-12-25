'use client';
import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;

/**
 * Departments: add, rename, reorder (the Office fills zones in this order) and delete. The API
 * refuses a delete while working agents or a budget still point at the department.
 */
export function DepartmentsDialog({ onClose }: { onClose: () => void }) {
  const { snapshot, act, request, loading, error } = useWorkspace();
  const departments = [...snapshot.departments].sort((a, b) => a.sort - b.sort) as Row[];
  const [name, setName] = useState('');
  const members = (id: string) =>
    snapshot.agents.filter((a) => a.departmentId === id && !a.archivedAt).length;

  const rename = (d: Row, next: string) => {
    const trimmed = next.trim();
    if (!trimmed || trimmed === d.name) return;
    void act(() => request(`/departments/${d.id}`, { name: trimmed }, 'PATCH'), 'Renamed');
  };
  // Re-number every row so equal or sparse sort values still move by one place.
  const move = (index: number, by: -1 | 1) => {
    const order = [...departments];
    const [row] = order.splice(index, 1);
    order.splice(index + by, 0, row);
    void act(async () => {
      for (const [i, d] of order.entries())
        if (d.sort !== (i + 1) * 10)
          await request(`/departments/${d.id}`, { sort: (i + 1) * 10 }, 'PATCH');
    });
  };
  const remove = (d: Row) => {
    if (confirm(`Delete the ${d.name} department?`))
      void act(() => request(`/departments/${d.id}`, undefined, 'DELETE'), `${d.name} deleted`);
  };
  const add = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const sort = (departments.at(-1)?.sort ?? 0) + 10;
    void act(async () => {
      await request('/departments', { name: trimmed, sort });
      setName('');
    }, `${trimmed} added`);
  };

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Departments"
      description="The Office gives each department a zone, in this order."
    >
      <div className="dialog-body">
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <ul className="flex flex-col gap-2" aria-label="Departments">
          {departments.map((d, i) => {
            const count = members(d.id);
            return (
              <li key={d.id} className="flex items-center gap-2">
                <input
                  // Keyed by name so a rename from elsewhere resets the field.
                  key={d.name}
                  className="min-w-0 flex-1"
                  aria-label={`Name of ${d.name}`}
                  defaultValue={d.name}
                  maxLength={100}
                  onBlur={(e) => rename(d, e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
                <span className="subtle w-16 text-right text-xs">
                  {count} agent{count === 1 ? '' : 's'}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move ${d.name} up`}
                  disabled={loading || i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={14} />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move ${d.name} down`}
                  disabled={loading || i === departments.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={14} />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${d.name}`}
                  title={count ? 'Move its agents to another department first' : undefined}
                  disabled={loading || count > 0}
                  onClick={() => remove(d)}
                >
                  <Trash2 size={14} />
                </Button>
              </li>
            );
          })}
          {!departments.length && (
            <li className="subtle text-sm">No departments. Agents sit together in the Office.</li>
          )}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            className="min-w-0 flex-1"
            aria-label="New department name"
            placeholder="New department"
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
          <Button disabled={loading || !name.trim()}>
            <Plus size={14} /> Add
          </Button>
        </form>
      </div>
    </Dialog>
  );
}
