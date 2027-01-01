'use client';
import { useState } from 'react';
import { FileCode2, Library, Plus, Puzzle, Search } from 'lucide-react';
import { Button } from '../ui/button';
import { Segmented } from '../ui/segmented';
import { Empty, SearchBox } from '../shell/common';
import { setShellPref, useShellPrefs, type ShellPrefs } from '../shell/lib/shell-prefs';
import { useWorkspace } from '../shell/workspace';
import { HostPlugins } from './host-plugins';
import type { HostPluginRow } from './plugin-format';
import { PluginInstallDialog } from './plugin-install-dialog';
import { SkillCatalog, type CatalogSkill } from './skill-catalog';
import { SkillDialog } from './skill-dialog';
import { matchingPlugins, matchingSkills } from './skill-search';

type Row = Record<string, any>;
type LibrarySkill = {
  id: string;
  slug: string;
  description: string;
  revision: number;
  global: boolean;
};
type View = ShellPrefs['skillsView'];

const scans = {
  discovered: {
    text: 'Discover local skills',
    path: '/skills/discover',
    message: 'Discovery queued on the host runner',
  },
  plugins: {
    text: 'Scan plugins',
    path: '/host-plugins/discover',
    message: 'Plugin scan queued on the host runner',
  },
};

/** Library, skills found on this machine, and host plugins: a tab each, with one search over all. */
export function SkillsScreen() {
  const { snapshot, act, request, loading } = useWorkspace();
  const { skillsView: view } = useShellPrefs();
  const [query, setQuery] = useState('');
  // undefined: editor closed; null: a new skill.
  const [editing, setEditing] = useState<Row | null | undefined>(undefined);
  const [installing, setInstalling] = useState(false);
  const catalog: CatalogSkill[] = snapshot.settings.skillCatalog ?? [];
  const installed = (snapshot.hostPlugins as HostPluginRow[]).filter((p) => p.installed);

  const skills = matchingSkills(snapshot.skills as LibrarySkill[], query);
  const discovered = matchingSkills(catalog, query);
  const plugins = matchingPlugins(installed, query);
  const total = { library: snapshot.skills, discovered: catalog, plugins: installed }[view].length;
  const shown = { library: skills, discovered, plugins }[view].length;
  const scan = view === 'library' ? null : scans[view];
  const show = (next: View) => setShellPref({ skillsView: next });

  return (
    <div className="skills-page flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-medium">Skills & Plugins</h1>
        {view === 'plugins' ? (
          <Button onClick={() => setInstalling(true)}>
            <Plus size={14} /> Install plugin
          </Button>
        ) : (
          <Button
            onClick={() => {
              // The new skill's card appears in the library.
              show('library');
              setEditing(null);
            }}
          >
            <Plus size={14} /> Create skill
          </Button>
        )}
      </div>
      <div className="skills-bar">
        <Segmented
          label="What to show"
          options={[
            { value: 'library', label: 'Library', count: skills.length },
            { value: 'discovered', label: 'On this Mac', count: discovered.length },
            { value: 'plugins', label: 'Plugins', count: plugins.length },
          ]}
          value={view}
          onChange={show}
        />
        <SearchBox value={query} onChange={setQuery} placeholder="Search name or description…" />
        {scan && (
          <Button
            className="ml-auto"
            variant="outline"
            disabled={loading}
            onClick={() => void act(() => request(scan.path, {}), scan.message)}
          >
            <Search size={15} /> {scan.text}
          </Button>
        )}
      </div>
      {total > 0 && !shown ? (
        <p className="panel px-4 py-6 text-center text-sm text-muted">
          Nothing here matches “{query}”. The number on each tab shows where it does.
        </p>
      ) : view === 'plugins' ? (
        <HostPlugins plugins={plugins} />
      ) : !total ? (
        <section className="panel">
          {view === 'library' ? (
            <Empty
              icon={Library}
              title="Build your agents’ toolkit"
              description="Import skills you already have from On this Mac, or write your own. Imported skills are independent, editable copies."
            />
          ) : (
            <Empty
              icon={Puzzle}
              title="No skills found yet"
              description="Select Discover local skills. The host runner then lists the skills your coding agents already have."
            />
          )}
        </section>
      ) : view === 'library' ? (
        <div className="skill-grid">
          {skills.map((skill) => (
            <SkillCard key={skill.id} skill={skill} onOpen={() => setEditing(skill)} />
          ))}
        </div>
      ) : (
        <SkillCatalog skills={discovered} />
      )}
      {installing && <PluginInstallDialog onClose={() => setInstalling(false)} />}
      {editing !== undefined && (
        <SkillDialog
          key={editing?.id || 'new'}
          skill={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}

function SkillCard({ skill, onOpen }: { skill: LibrarySkill; onOpen: () => void }) {
  const { snapshot } = useWorkspace();
  const agents = snapshot.agents.filter((a) => a.skillIds.includes(skill.id) && !a.archivedAt);
  const used = skill.global || agents.length > 0;
  return (
    <button type="button" className="skill-card" onClick={onOpen}>
      <div className="skill-card-head">
        <FileCode2 size={16} aria-hidden />
        <h3 title={skill.slug}>{skill.slug}</h3>
        <span className="revision-label">v{skill.revision}</span>
      </div>
      <p>{skill.description}</p>
      <span className="skill-card-used" data-used={used || undefined}>
        {skill.global
          ? 'All agents'
          : used
            ? `Used by ${agents.length} agent${agents.length === 1 ? '' : 's'}`
            : 'Not used yet'}
      </span>
    </button>
  );
}
