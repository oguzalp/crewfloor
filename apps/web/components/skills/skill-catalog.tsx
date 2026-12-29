'use client';
import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import { skillSource } from './skill-search';

export type CatalogSkill = { path: string; slug: string; description: string };

/** Skills the host runner found on this machine, a line each; imports are independent copies. */
export function SkillCatalog({ skills }: { skills: CatalogSkill[] }) {
  return (
    <section className="panel" aria-label="Discovered on this Mac">
      {skills.map((s) => (
        <CatalogItem key={s.path} skill={s} />
      ))}
    </section>
  );
}

function CatalogItem({ skill }: { skill: CatalogSkill }) {
  const { snapshot, act, request } = useWorkspace();
  const [open, setOpen] = useState(false);
  const inLibrary = snapshot.skills.some((k) => k.slug === skill.slug);
  return (
    <div className="catalog-item" data-testid="catalog-item">
      <div className="catalog-row">
        <button
          type="button"
          className="catalog-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight size={14} aria-hidden />
          <span className="catalog-name">{skill.slug}</span>
          <span className="catalog-summary">{!open && skill.description}</span>
          <span className="catalog-source">{skillSource(skill.path)}</span>
        </button>
        <div className="catalog-action">
          {inLibrary ? (
            'In library'
          ) : (
            <Button
              variant="outline"
              size="sm"
              aria-label={`Import copy of ${skill.slug}`}
              onClick={() =>
                void act(() => request('/skills/import', { path: skill.path }), 'Import queued')
              }
            >
              Import copy
            </Button>
          )}
        </div>
      </div>
      {open && (
        <div className="catalog-detail">
          <p>{skill.description}</p>
          <code>{skill.path}</code>
        </div>
      )}
    </div>
  );
}
