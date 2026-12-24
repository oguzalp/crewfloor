'use client';
import { useState } from 'react';
import { FolderGit2, Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { Empty, PanelHeading, SearchBox, matching } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { HooksDialog } from './hooks-dialog';
import { FolderRow } from './folder-row';
import { ProjectDialog } from './project-dialog';
import { ProjectSettingsDialog } from './project-settings-dialog';
import { useRunners } from './use-runners';

type Row = Record<string, any>;
const PAGE = 20;
const policyLabel: Record<string, string> = {
  auto_after_review: 'After a passing review',
  human: 'Ask me',
};

/** Projects (#189): a searchable, paged table; a row (or its Settings) opens its rules. */
export function ProjectsPanel() {
  const { snapshot, act, request, loading } = useWorkspace();
  const runnerName = new Map(useRunners().runners?.map((r) => [r.id, r.name]));
  const [addOpen, setAddOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [hooksFor, setHooksFor] = useState<Row | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  const archived = snapshot.archivedProjects ?? [];
  const all = showArchived ? [...snapshot.projects, ...archived] : snapshot.projects;
  const shown = matching(all, query);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const at = Math.min(page, pages - 1);
  const rows = shown.slice(at * PAGE, at * PAGE + PAGE);
  const editing = snapshot.projects.find((p) => p.id === editId) ?? null;
  return (
    <section className="panel">
      <PanelHeading
        title="Projects"
        count={snapshot.projects.length}
        right={
          <div className="flex gap-2">
            {archived.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setShowArchived((v) => !v)}>
                {showArchived ? 'Hide archived' : `Show archived (${archived.length})`}
              </Button>
            )}
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus size={14} /> Add project
            </Button>
          </div>
        }
      />
      {all.length ? (
        <>
          <div className="px-3 pb-3">
            <SearchBox
              value={query}
              onChange={(q) => {
                setQuery(q);
                setPage(0);
              }}
              placeholder="Search projects by name or path…"
            />
          </div>
          <div className="table-scroll">
            <table className="run-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Runner</th>
                  <th>Merge</th>
                  <th className="nowrap">CEO plans</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) =>
                  p.archivedAt ? (
                    <tr key={p.id} aria-label={p.name} className="opacity-70">
                      <td className="w-full max-w-0">
                        <strong className="block truncate text-sm">
                          {p.name} <span className="text-xs font-normal text-muted">Archived</span>
                        </strong>
                        <code className="block truncate text-xs text-faint">{p.path}</code>
                      </td>
                      <td className="nowrap">{runnerName.get(p.runnerId)}</td>
                      <td colSpan={2} />
                      <td className="nowrap text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={loading}
                          aria-label={`Restore ${p.name}`}
                          onClick={() =>
                            void act(
                              () => request(`/projects/${p.id}/unarchive`, {}),
                              `${p.name} restored; its workflows and schedules stay off`,
                            )
                          }
                        >
                          Restore
                        </Button>
                      </td>
                    </tr>
                  ) : p.folderStatus !== 'ready' ? (
                    <FolderRow key={p.id} project={p} runner={runnerName.get(p.runnerId)} />
                  ) : (
                    // The whole row opens the settings; the button keeps it reachable by keyboard.
                    <tr key={p.id} aria-label={p.name} onClick={() => setEditId(p.id)}>
                      {/* max-w-0 + w-full: the long path truncates instead of widening the table. */}
                      <td className="w-full max-w-0">
                        <strong className="block truncate text-sm">{p.name}</strong>
                        <code className="block truncate text-xs text-faint">{p.path}</code>
                      </td>
                      <td className="nowrap">{runnerName.get(p.runnerId)}</td>
                      <td className="nowrap">
                        {policyLabel[p.mergePolicy] ?? p.mergePolicy} · {p.mergeMethod}
                      </td>
                      <td className="nowrap">
                        {p.autoConfirmPlans ? `Automatic, up to ${p.planTaskLimit}` : 'Ask me'}
                      </td>
                      <td className="text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Settings for ${p.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditId(p.id);
                          }}
                        >
                          Settings
                        </Button>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
          {!shown.length && <p className="subtle px-3 py-4">No projects match.</p>}
          {shown.length > PAGE && (
            <div className="flex items-center justify-between px-3 py-2 text-sm text-muted">
              <span>
                {at * PAGE + 1}–{Math.min(shown.length, (at + 1) * PAGE)} of {shown.length}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={!at} onClick={() => setPage(at - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={at >= pages - 1}
                  onClick={() => setPage(at + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      ) : (
        <Empty
          icon={FolderGit2}
          title="Give your agents a workspace"
          description="Start a new project from a name, clone a repository, or connect a folder within your host PROJECT_ROOTS."
        />
      )}
      <ProjectDialog open={addOpen} onClose={() => setAddOpen(false)} />
      <ProjectSettingsDialog
        project={editing}
        onClose={() => setEditId(null)}
        onHooks={(p) => {
          setEditId(null);
          setHooksFor(p);
        }}
      />
      <HooksDialog project={hooksFor} onClose={() => setHooksFor(null)} />
    </section>
  );
}
