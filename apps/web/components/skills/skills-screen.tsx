'use client';
import { useState } from 'react';
import { ArrowUpRight, FileCode2, Library, Plus, Search } from 'lucide-react';
import { Button } from '../ui/button';
import { Empty, SearchBox, matching } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { HostPlugins } from './host-plugins';
import { SkillCatalog } from './skill-catalog';
import { SkillDialog } from './skill-dialog';

type Row = Record<string, any>;

// Ported from the classic Skills page: library, editor, revisions, discover and import.
export function SkillsScreen() {
  const { snapshot, act, request } = useWorkspace();
  const [query, setQuery] = useState('');
  // undefined: editor closed; null: a new skill.
  const [editing, setEditing] = useState<Row | null | undefined>(undefined);
  const catalog: Row[] | undefined = snapshot.settings.skillCatalog;
  const usedBy = (id: string) =>
    snapshot.agents.filter((a) => a.skillIds.includes(id) && !a.archivedAt).length;

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-medium">Skills & Plugins</h1>
        <Button onClick={() => setEditing(null)}>
          <Plus size={14} /> Create skill
        </Button>
      </div>
      <div className="toolbar">
        <SearchBox value={query} onChange={setQuery} placeholder="Search your skill library…" />
        <Button
          variant="outline"
          onClick={() =>
            void act(() => request('/skills/discover', {}), 'Discovery queued on the host runner')
          }
        >
          <Search size={15} /> Discover local skills
        </Button>
      </div>
      <div className="skill-grid">
        {matching(snapshot.skills, query).map((skill) => (
          <button className="skill-card" key={skill.id} onClick={() => setEditing(skill)}>
            <div className="skill-card-head">
              <span className="skill-symbol">
                <FileCode2 size={21} />
              </span>
              <span className="revision-label">v{skill.revision}</span>
            </div>
            <h3>{skill.slug}</h3>
            <p>{skill.description}</p>
            <div className="skill-card-footer">
              <span>
                {skill.global
                  ? 'All agents'
                  : `Used by ${usedBy(skill.id)} agent${usedBy(skill.id) === 1 ? '' : 's'}`}
              </span>
              <ArrowUpRight size={15} />
            </div>
          </button>
        ))}
      </div>
      {!snapshot.skills.length && (
        <section className="panel">
          <Empty
            icon={Library}
            title="Build your agents’ toolkit"
            description="Discover installed skills or write your own. Imported skills are independent, editable copies."
          />
        </section>
      )}
      {catalog && <SkillCatalog catalog={catalog} query={query} />}
      <HostPlugins />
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
