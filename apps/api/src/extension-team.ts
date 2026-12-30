import { Router } from 'express';
import { inArray, like, or } from 'drizzle-orm';
import {
  renameSkill,
  skillRunsCommands,
  updateTeamSkillsSchema,
  type TeamFile,
} from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { db } from './db.js';
import { ConflictError } from './errors.js';
import * as s from './schema.js';
import { saveSkill } from './service.js';

/**
 * The team's skills against the library: the copy an import made, under its own name or a renamed
 * one (`name-2`). A skill of that name from elsewhere is the person's own and is never touched.
 */
async function teamSkills(file: TeamFile) {
  if (!file.skills.length) return [];
  const rows = await db
    .select({
      id: s.skills.id,
      slug: s.skills.slug,
      content: s.skills.content,
      revision: s.skills.revision,
      source: s.skills.source,
    })
    .from(s.skills)
    .where(
      or(
        inArray(
          s.skills.slug,
          file.skills.map((x) => x.name),
        ),
        like(s.skills.source, 'team:%'),
      ),
    );
  return file.skills.map(({ name, content }) => {
    const imported = rows.filter((x) => x.source === `team:${file.name}`);
    const mine =
      imported.find((x) => x.slug === name) ??
      imported.find((x) => x.slug.replace(/-\d+$/, '') === name.slice(0, 60));
    const text = mine && mine.slug !== name ? renameSkill(content, mine.slug) : content;
    const state = mine
      ? mine.content === text
        ? ('same' as const)
        : ('different' as const)
      : rows.some((x) => x.slug === name)
        ? ('yours' as const)
        : ('new' as const);
    return {
      name,
      state,
      id: mine?.id ?? null,
      slug: mine?.slug ?? name,
      revision: mine?.revision ?? null,
      content: text,
      runsCommands: skillRunsCommands(content),
    };
  });
}

/** #17: the team an extension brings. The import itself is `/teams/import`, with its preview. */
export function extensionTeamRoutes(teams: ReadonlyMap<string, TeamFile>) {
  const router = Router();
  const teamOf = (id: string) => {
    const file = teams.get(id);
    if (!file) throw new NotFoundError('This extension has no team');
    return file;
  };
  router.get('/extensions/:id/team', async (req, res) => {
    const file = teamOf(req.params.id);
    res.json({
      name: file.name,
      description: file.description,
      agents: file.agents.map((x) => x.name),
      workflows: file.workflows.map((x) => x.name),
      skills: await teamSkills(file),
      content: JSON.stringify(file, null, 2),
    });
  });
  // The old text stays as a revision of the skill, so an own edit can be brought back.
  router.post('/extensions/:id/team/skills', async (req, res) => {
    const file = teamOf(req.params.id);
    const chosen = updateTeamSkillsSchema.parse(req.body).skills;
    const now = await teamSkills(file);
    const todo = chosen.map(({ name, revision }) => {
      const skill = now.find((x) => x.name === name);
      if (!skill || skill.state === 'yours') throw new NotFoundError(`No team skill ${name} here`);
      if (skill.revision !== revision)
        throw new ConflictError(`${skill.slug} changed since you opened this. Look at it again`);
      return skill;
    });
    for (const { state, id, revision, content } of todo)
      if (state === 'different') await saveSkill(content, id!, revision!);
      else if (state === 'new') await saveSkill(content, undefined, undefined, `team:${file.name}`);
    res.status(201).json({ ok: true, skills: todo.map((x) => x.slug) });
  });
  return router;
}
