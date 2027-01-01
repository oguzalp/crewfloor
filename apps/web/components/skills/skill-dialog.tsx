'use client';
import { formatDateTime } from '../../lib/format-date';
import { useState } from 'react';
import Link from 'next/link';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { MarkdownEditor } from '../ui/markdown-editor';
import { useWorkspace } from '../shell/workspace';
import { lineDiff, type DiffLine } from '../../lib/line-diff';
import { Switch } from './host-plugins';

type Row = Record<string, any>;
type Compare = { title: string; lines: DiffLine[] };

const template =
  '---\nname: my-skill\ndescription: Describe when this skill should be used\n---\n\n# Instructions\n\n';

// Ported from the classic skill editor: Markdown draft, save as a new revision, load old ones.
export function SkillDialog({ skill, onClose }: { skill: Row | null; onClose: () => void }) {
  const { act, error, loading, request } = useWorkspace();
  const [draft, setDraft] = useState<string>(skill?.content || template);
  const [revisions, setRevisions] = useState<Row[]>([]);
  const [compare, setCompare] = useState<Compare | null>(null);
  // Set after a 409: the latest revision someone else saved while this editor was open.
  const [latest, setLatest] = useState<Row | null>(null);
  const loadRevisions = async (id: string): Promise<Row[]> => {
    const rows: Row[] = await request(`/skills/${id}/revisions`);
    setRevisions(rows);
    return rows;
  };
  const save = (expected?: number) =>
    act(async () => {
      try {
        await request(
          skill ? `/skills/${skill.id}` : '/skills',
          { content: draft, ...(skill ? { revision: expected ?? skill.revision } : {}) },
          skill ? 'PUT' : 'POST',
        );
      } catch (e) {
        // The draft stays in the textarea; the other edit is already in history, nothing is lost.
        if (skill && (e as { status?: number }).status === 409)
          setLatest((await loadRevisions(skill.id))[0] ?? null);
        throw e;
      }
      onClose();
    }, 'Skill saved');

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={skill ? 'Edit skill' : 'Create skill'}
    >
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <div className="dialog-form">
        {latest && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>v{latest.revision} is the latest. Your draft is kept below.</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setCompare({
                  title: `v${latest.revision} → your draft`,
                  lines: lineDiff(latest.content, draft),
                })
              }
            >
              Compare with v{latest.revision}
            </Button>
            <Button size="sm" disabled={loading} onClick={() => void save(latest.revision)}>
              Save as v{latest.revision + 1}
            </Button>
          </div>
        )}
        <MarkdownEditor
          className="code-editor"
          frontmatter
          aria-label="Skill Markdown"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          spellCheck={false}
        />
        <div className="dialog-actions">
          {skill && (
            <Button variant="outline" onClick={() => void act(() => loadRevisions(skill.id))}>
              Version history
            </Button>
          )}
          <Button disabled={loading} onClick={() => void save()}>
            Save skill
          </Button>
        </div>
        {compare && <CompareView compare={compare} onClose={() => setCompare(null)} />}
        {revisions.map((r, k) => {
          const previous = revisions[k + 1];
          return (
            <div className="revision-row items-center" key={r.id}>
              <span>
                v{r.revision} · {formatDateTime(r.createdAt)}
                {k === 0 && ' · current'}
              </span>
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!previous}
                  onClick={() =>
                    previous &&
                    setCompare({
                      title: `v${previous.revision} → v${r.revision}`,
                      lines: lineDiff(previous.content, r.content),
                    })
                  }
                >
                  Compare with previous
                </Button>
                <Button variant="outline" size="sm" onClick={() => setDraft(r.content)}>
                  Restore
                </Button>
              </span>
            </div>
          );
        })}
        {skill && <GlobalSwitch skillId={skill.id} />}
        {skill && <UsedBy skillId={skill.id} />}
      </div>
    </Dialog>
  );
}

function CompareView({ compare, onClose }: { compare: Compare; onClose: () => void }) {
  return (
    <section aria-label="Compare" className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-sm">
        <span>{compare.title}</span>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close compare
        </Button>
      </div>
      <pre className="diff-block">{compare.lines.map((l) => `${l.kind} ${l.text}`).join('\n')}</pre>
    </section>
  );
}

/** Global skills load in every Claude and Codex run; agents can still opt out (#144). */
function GlobalSwitch({ skillId }: { skillId: string }) {
  const { snapshot, act, request, loading } = useWorkspace();
  const skill = snapshot.skills.find((s) => s.id === skillId);
  if (!skill) return null;
  return (
    <Switch
      label={`Available to all agents: ${skill.slug}`}
      text="Available to all agents"
      checked={!!skill.global}
      disabled={loading}
      onChange={(global) =>
        void act(
          () => request(`/skills/${skillId}/global`, { global }, 'PUT'),
          `${skill.slug} ${global ? 'on' : 'off'} for all agents`,
        )
      }
    />
  );
}

function UsedBy({ skillId }: { skillId: string }) {
  const { snapshot } = useWorkspace();
  const agents = snapshot.agents.filter((a) => a.skillIds.includes(skillId) && !a.archivedAt);
  return (
    <section aria-label="Used by" className="text-sm">
      <span className="text-label font-medium">Used by</span>
      {agents.length ? (
        <ul>
          {agents.map((a) => (
            <li key={a.id}>
              <Link href="/agents">{a.name}</Link> ·{' '}
              {a.skillPins[skillId] ? `pinned v${a.skillPins[skillId]}` : 'latest'}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-faint">No agent uses this skill yet. Assign it in the agent editor.</p>
      )}
    </section>
  );
}
