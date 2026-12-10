'use client';
import { FileCode2 } from 'lucide-react';
import { Button } from '../ui/button';
import { PanelHeading } from '../shell/common';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;

// Ported from the classic "Discovered on this Mac" panel; imports are independent copies.
export function SkillCatalog({ catalog, query }: { catalog: Row[]; query: string }) {
  const { snapshot, act, request } = useWorkspace();
  const inLibrary = (slug: string) => snapshot.skills.some((k) => k.slug === slug);
  return (
    <section className="panel">
      <PanelHeading title="Discovered on this Mac" count={catalog.length} />
      <div className="catalog">
        {catalog
          .filter((s) => s.slug.includes(query))
          .map((s) => (
            <div className="catalog-row" key={s.path}>
              <FileCode2 size={17} />
              <div>
                <strong>{s.slug}</strong>
                <small>{s.description}</small>
                <code>{s.path}</code>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={inLibrary(s.slug)}
                onClick={() =>
                  void act(() => request('/skills/import', { path: s.path }), 'Import queued')
                }
              >
                {inLibrary(s.slug) ? 'In library' : 'Import copy'}
              </Button>
            </div>
          ))}
      </div>
    </section>
  );
}
