import path from 'node:path';
import { z } from 'zod';
import {
  callingRunner,
  dsql,
  NotFoundError,
  Router,
  sendRunnerCommand,
  sql,
  type ApiExtension,
} from '@crewfloor/api/extension';
import team from './team.json' with { type: 'json' };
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
routes.get('/hosts', async (_req, res) => {
  res.json(await sql`SELECT hostname FROM ext_example_notes.hosts ORDER BY hostname`);
});
routes.post('/scan', async (_req, res) => {
  await sendRunnerCommand('example-notes', 'scan', { reason: 'asked' });
  res.status(202).json({ ok: true });
});

const runnerRoutes = Router();
runnerRoutes.post('/host', async (req, res) => {
  const { hostname } = z.object({ hostname: z.string().max(200) }).parse(req.body);
  await sql`INSERT INTO ext_example_notes.hosts(runner_id,hostname)
    VALUES(${callingRunner(req).id},${hostname})
    ON CONFLICT (runner_id) DO UPDATE SET hostname=excluded.hostname`;
  res.json({ ok: true });
});

export const exampleExtension: ApiExtension = {
  manifest,
  team,
  routes,
  runnerRoutes,
  /** A project's note decides about its runs, so that a test can see each answer. */
  beforeRun: async (tx, run) => {
    const [note] = await tx.execute<{ text: string }>(
      dsql`SELECT text FROM ext_example_notes.notes WHERE project_id=${run.projectId}`,
    );
    if (!note) return;
    if (note.text === 'broken') await tx.execute(dsql`SELECT * FROM no_such_table`);
    if (note.text.startsWith('hold: ')) return { hold: note.text.slice(6) };
    if (note.text.startsWith('refuse: ')) return { refuse: note.text.slice(8) };
    return {
      env: { EXAMPLE_NOTE: note.text },
      instructions: `Project note: ${note.text}`,
      deny: ['rm-notes:*'],
    };
  },
  migrations: path.resolve(import.meta.dirname, 'migrations'),
};
