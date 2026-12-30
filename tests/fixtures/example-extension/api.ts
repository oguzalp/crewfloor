import path from 'node:path';
import { z } from 'zod';
import { NotFoundError, Router, sql, type ApiExtension } from '@crewfloor/api/extension';
import manifest from './crewfloor-extension.json' with { type: 'json' };

const routes = Router();
const projectId = (value: unknown) => z.guid().parse(value);

routes.get('/notes/:projectId', async (req, res) => {
  const [note] = await sql`
    SELECT text FROM ext_example_notes.notes WHERE project_id=${projectId(req.params.projectId)}`;
  if (!note) throw new NotFoundError('No note for this project');
  res.json(note);
});
routes.put('/notes/:projectId', async (req, res) => {
  const { text } = z.object({ text: z.string().trim().min(1).max(500) }).parse(req.body);
  await sql`INSERT INTO ext_example_notes.notes(project_id,text)
    VALUES(${projectId(req.params.projectId)},${text})
    ON CONFLICT (project_id) DO UPDATE SET text=excluded.text`;
  res.json({ ok: true });
});

export const exampleExtension: ApiExtension = {
  manifest,
  routes,
  migrations: path.resolve(import.meta.dirname, 'migrations'),
};
