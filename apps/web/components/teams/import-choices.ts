import { skillNeedsChoice, type ImportTeam, type TeamPlan } from '@crewfloor/shared';

export type Choices = Pick<ImportTeam, 'ownPermissions' | 'grants' | 'skills' | 'projectId'>;
export const noChoices: Choices = { ownPermissions: [], grants: [], skills: [], projectId: null };

/** What happens to a skill of the file, in the words of the preview. */
export function skillOutcome(skill: TeamPlan['skills'][number], choices: Choices) {
  if (skill.state === 'same') return 'Uses yours: the same text';
  if (skillNeedsChoice(skill) && !choices.skills.includes(skill.name))
    return skill.state === 'different' ? 'Uses yours: the text differs' : 'Left out';
  return skill.newName === skill.name ? 'New' : `Renamed to ${skill.newName}`;
}
export const nameOutcome = (name: string, newName: string) =>
  name === newName ? 'New' : `Renamed to ${newName}`;
