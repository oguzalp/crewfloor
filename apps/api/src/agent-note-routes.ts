import { Router, type Request } from 'express';
import { z } from 'zod';
import { addNote, agentNotes, deleteNote, editNote, keepNote } from './agent-notes.js';

/** #191. Under `/agents`, so everybody may read and only an admin may write (roles.ts). */
export const agentNoteRoutes = Router();
const id = (raw: string) => z.guid().parse(raw);
const change = (req: Request<{ id: string }>) => ({
  agentId: id(req.params.id),
  userId: req.user?.id ?? null,
});

agentNoteRoutes.get('/agents/:id/notes', async (req, res) => {
  res.json(await agentNotes(id(req.params.id)));
});
agentNoteRoutes.post('/agents/:id/notes', async (req, res) => {
  res.status(201).json(await addNote(change(req), req.body));
});
agentNoteRoutes.patch('/agents/:id/notes/:noteId', async (req, res) => {
  res.json(await editNote(change(req), id(req.params.noteId), req.body));
});
agentNoteRoutes.post('/agents/:id/notes/:noteId/keep', async (req, res) => {
  res.json(await keepNote(change(req), id(req.params.noteId), req.body ?? {}));
});
agentNoteRoutes.delete('/agents/:id/notes/:noteId', async (req, res) => {
  res.json(await deleteNote(id(req.params.id), id(req.params.noteId)));
});
