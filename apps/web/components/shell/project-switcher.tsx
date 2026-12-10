'use client';
import { useEffect, useState } from 'react';
import { Combobox } from '../ui/combobox';
import { ProjectDialog } from '../settings/project-dialog';
import { emptySnapshot } from './lib/snapshot';
import { useWorkspace } from './workspace';

const STORAGE_KEY = 'am-selected-project';
// Not a project id: picking it opens the project dialog and keeps the current selection.
const ADD_PROJECT = '__add-project';

export function ProjectSwitcher() {
  const { snapshot, selectedProject, setSelectedProject } = useWorkspace();
  const [addOpen, setAddOpen] = useState(false);
  // An archived or deleted project stops being the selection once the snapshot shows it gone.
  useEffect(() => {
    if (!selectedProject || snapshot === emptySnapshot) return;
    if (snapshot.projects.some((p) => p.id === selectedProject)) return;
    const timer = setTimeout(() => {
      setSelectedProject(null);
      localStorage.removeItem(STORAGE_KEY);
    }, 0);
    return () => clearTimeout(timer);
  }, [snapshot, selectedProject, setSelectedProject]);
  return (
    <>
      <Combobox
        label="Project"
        searchPlaceholder="Search projects…"
        value={selectedProject ?? 'all'}
        options={[
          { value: 'all', label: 'All projects' },
          ...snapshot.projects.map((p) => ({ value: p.id, label: p.name })),
          { value: ADD_PROJECT, label: 'Add project' },
        ]}
        onChange={(value) => {
          if (value === ADD_PROJECT) return setAddOpen(true);
          const next = value === 'all' ? null : value;
          setSelectedProject(next);
          if (next) localStorage.setItem(STORAGE_KEY, next);
          else localStorage.removeItem(STORAGE_KEY);
        }}
      />
      <ProjectDialog open={addOpen} onClose={() => setAddOpen(false)} />
    </>
  );
}
