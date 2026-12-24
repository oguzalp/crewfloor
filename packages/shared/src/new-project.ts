import { z } from 'zod';

export const absolutePath = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine((p) => p.startsWith('/') && !p.includes('\0'), 'Use an absolute project path')
  .refine(
    (p) => !p.split('/').some((x) => x === '.' || x === '..'),
    'Use a path without . or .. in it',
  );

/** #158: a project that starts from nothing; the runner makes its folder. */
export const newProjectSchema = z
  .object({
    // One line: it becomes the heading of AGENTS.md.
    name: z
      .string()
      .transform((x) => x.replace(/\s+/g, ' ').trim())
      .pipe(z.string().min(1, 'Give the project a name').max(100)),
    // What the user wants to achieve: the project's first goal.
    achieve: z.string().trim().max(5000).default(''),
    // Absent = a folder named after the project in the runner's first PROJECT_ROOTS entry.
    path: absolutePath.optional(),
    runnerId: z.guid().optional(),
  })
  .strict();
export type NewProject = z.input<typeof newProjectSchema>;

/** The `project.create` command. A repeated one is harmless: see the runner's `createProjectFolder()`. */
export const projectCreateCommandSchema = z.object({
  projectId: z.guid(),
  name: z.string().min(1).max(100),
  achieve: z.string().max(5000),
  path: absolutePath,
});
export type ProjectCreateCommand = z.infer<typeof projectCreateCommandSchema>;

export const projectFolderResultSchema = z
  .object({ commandId: z.guid(), error: z.string().max(5000).nullable() })
  .strict();
export type ProjectFolderResult = z.infer<typeof projectFolderResultSchema>;

/** A folder name for a project: ASCII, lower case; accents and Turkish letters are folded. */
export function folderName(name: string) {
  const slug = name
    // Neither splits into a base letter and a mark, so NFKD leaves them alone.
    .replace(/ı/g, 'i')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
  return slug || 'project';
}

/** Where a new project goes when the user names no folder; null until the runner reported its roots. */
export const defaultProjectPath = (roots: string[] | undefined, name: string) =>
  roots?.[0] ? `${roots[0].replace(/\/+$/, '')}/${folderName(name)}` : null;

/** The only two files a new project starts with. Settings, agents and skills stay in Crewfloor. */
export function starterFiles(p: { name: string; achieve: string }): Record<string, string> {
  return {
    'AGENTS.md': [
      `# ${p.name}`,
      ...(p.achieve ? [`## Goal\n\n${p.achieve}`] : []),
      '## Working here\n\n- Keep this file short. Add the real commands and conventions of this project as they appear.',
    ]
      .join('\n\n')
      .concat('\n'),
    'CLAUDE.md': '@AGENTS.md\n',
  };
}
