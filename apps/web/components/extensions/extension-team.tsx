'use client';
import { useCallback, useEffect, useState } from 'react';
import { PanelHeading } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { ImportTeamDialog } from '../teams/import-team-dialog';
import { Button } from '../ui/button';
import { UpdateSkillsDialog } from './update-skills-dialog';

export type TeamSkill = {
  name: string;
  state: 'same' | 'different' | 'new' | 'yours';
  slug: string;
  revision: number | null;
  content: string;
  runsCommands: boolean;
};
type Team = {
  name: string;
  description: string;
  agents: string[];
  workflows: string[];
  skills: TeamSkill[];
  content: string;
};
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The team an extension brings (#17): import it, or take its newer skill texts later. */
export function ExtensionTeam({ extensionId }: { extensionId: string }) {
  const { request } = useWorkspace();
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<'import' | 'update' | null>(null);
  const load = useCallback(
    () =>
      request('/extensions')
        .then((list: { id: string; team: boolean }[]) =>
          list.some((x) => x.id === extensionId && x.team)
            ? request(`/extensions/${extensionId}/team`)
            : null,
        )
        .then(setTeam, (e: Error) => setError(e.message)),
    [request, extensionId],
  );
  useEffect(() => void load(), [load]);
  const close = () => {
    setOpen(null);
    void load();
  };
  if (error) return <p className="error-text">{error}</p>;
  if (!team) return null;
  // Before the first import nothing of the team is here, so there is nothing to update.
  const imported = team.skills.some((x) => x.state === 'same' || x.state === 'different');
  const changed = imported
    ? team.skills.filter((x) => x.state === 'different' || x.state === 'new')
    : [];
  return (
    <section className="panel">
      <PanelHeading title="Team" />
      <div className="flex flex-wrap items-center gap-3 px-3 pb-3">
        <div className="min-w-0 flex-1 text-sm">
          <strong>{team.name}</strong>
          {team.description && <p className="m-0 text-muted">{team.description}</p>}
          <p className="m-0 text-muted">
            {[
              count(team.agents.length, 'agent'),
              count(team.skills.length, 'skill'),
              count(team.workflows.length, 'workflow'),
            ].join(', ')}
            : {team.agents.join(', ')}
          </p>
        </div>
        {changed.length > 0 && (
          <Button onClick={() => setOpen('update')}>Update skills ({changed.length})</Button>
        )}
        <Button variant="outline" onClick={() => setOpen('import')}>
          Import team
        </Button>
      </div>
      {open === 'import' && <ImportTeamDialog content={team.content} onClose={close} />}
      {open === 'update' && (
        <UpdateSkillsDialog extensionId={extensionId} skills={changed} onClose={close} />
      )}
    </section>
  );
}
