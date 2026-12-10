import { Router } from 'express';
import { createApiToken, listApiTokens, revokeApiToken } from './api-tokens.js';

// Mounted under /api/v1, so the browser cookie is required; a personal token never reaches here.
// Each member sees, creates and revokes only their own tokens (#66).
export const apiTokenRoutes = Router();
apiTokenRoutes.get('/api-tokens', async (req, res) => {
  res.json(await listApiTokens(req.user!.id));
});
apiTokenRoutes.post('/api-tokens', async (req, res) => {
  res.status(201).json(await createApiToken(req.body, req.user!.id));
});
apiTokenRoutes.delete('/api-tokens/:id', async (req, res) => {
  res.json(await revokeApiToken(req.params.id, req.user!.id));
});
