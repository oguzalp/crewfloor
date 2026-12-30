'use client';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useWorkspace } from '../shell/workspace';
import { TeamText, Tick, toggled } from '../teams/team-text';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import type { TeamSkill } from './extension-team';

/** Takes the extension's text for the chosen skills; the agents that use them stay as they are. */
export function UpdateSkillsDialog({
  extensionId,
  skills,
  onClose,
}: {
  extensionId: string;
  skills: TeamSkill[];
  onClose: () => void;
}) {
  const { request, act, error, loading } = useWorkspace();
  const [chosen, setChosen] = useState<string[]>([]);
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Update skills"
      description="These differ from the extension's version. Your agents stay as they are, and a replaced text stays in the skill's versions."
    >
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await request(`/extensions/${extensionId}/team/skills`, {
              skills: skills
                .filter((x) => chosen.includes(x.name))
                .map(({ name, revision }) => ({ name, revision })),
            });
            onClose();
          }, 'Skills updated');
        }}
      >
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {skills.map((skill) => (
            <li
              key={skill.name}
              className="flex flex-col gap-2 rounded-control border border-line p-3"
            >
              <Tick
                checked={chosen.includes(skill.name)}
                onChange={(on) => setChosen(toggled(chosen, skill.name, on))}
              >
                {skill.state === 'new'
                  ? `Add ${skill.slug}. Give it to an agent afterwards`
                  : `Replace the text of ${skill.slug}`}
              </Tick>
              {skill.runsCommands && (
                <div className="alert" role="note">
                  This skill can run commands on your computer without asking.
                </div>
              )}
              <TeamText label={`New text of ${skill.slug}`} text={skill.content} />
            </li>
          ))}
        </ul>
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={loading || !chosen.length}>
            {loading ? <Loader2 size={15} className="spin" /> : 'Update skills'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
