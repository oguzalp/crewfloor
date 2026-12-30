/**
 * What each fictional task of the public demo is about and what its agent does: the brief, the
 * files it changes, the command it runs and its answer. A run plays the story its task's title
 * names, so its conversation and its changes always fit the task. Nothing here is real code.
 */
import { apiStories } from './stories-api.js';
import { salesforceStories } from './stories-salesforce.js';
import { teamStories } from './stories-team.js';
import { webStories } from './stories-web.js';
import type { DemoStory, Stories } from './story.js';

export const stories: Stories = {
  ...apiStories,
  ...webStories,
  ...salesforceStories,
  ...teamStories,
};

/** For a prompt no story names, such as a follow-up typed by the demo's owner. */
const other: DemoStory = {
  brief: '',
  intro: 'Let me look at where this stands before I change anything.',
  found: 'Everything this asks for is already in place, so there is nothing to change.',
  answer: 'I checked the project and found nothing left to do here. No files were changed.',
};

/** The story whose title the prompt names; the longest one when a title contains another. */
export function storyFor(prompt: string): DemoStory {
  const title = Object.keys(stories)
    .filter((t) => prompt.includes(t))
    .sort((a, b) => b.length - a.length)[0];
  return title ? stories[title]! : other;
}
