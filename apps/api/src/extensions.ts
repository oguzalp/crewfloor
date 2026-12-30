import { Router } from 'express';
import { loadExtensions, type ExtensionManifest } from '@crewfloor/shared';
import { apiExtensions } from './extension-registry.js';
import type { BeforeRun } from './extension-runs.js';

/** What an extension gives the API (#17). It is trusted code, built in like the rest of the app. */
export type ApiExtension = {
  /** The content of its `crewfloor-extension.json`. */
  manifest: unknown;
  /** Served under `/api/v1/extensions/<id>`, behind the sign-in, role and audit checks. */
  routes?: Router;
  /** Absolute folder of its `NNNN_name.up.sql` files; they run in its own database schema. */
  migrations?: string;
  /** Reports of its runner part, served to runners under `/api/v1/runner/extensions/<id>`. */
  runnerRoutes?: Router;
  /**
   * Asked in dispatch's transaction before a queued run starts, and again every tick while it holds
   * one. Read and write the database only: every other queued run waits for the answer.
   */
  beforeRun?: BeforeRun;
};
export type LoadedApiExtension = Omit<ApiExtension, 'manifest'> & { manifest: ExtensionManifest };

/** Every extension of this build. A damaged or incompatible one stops the app at start. */
export const installedExtensions = (): LoadedApiExtension[] => loadExtensions(apiExtensions);

export function extensionRoutes(list = installedExtensions()) {
  const router = Router();
  router.get('/extensions', (_req, res) => {
    res.json(
      list.map(({ manifest: { id, name, version, description } }) => ({
        id,
        name,
        version,
        description,
      })),
    );
  });
  for (const { manifest, routes, runnerRoutes } of list) {
    if (routes) router.use(`/extensions/${manifest.id}`, routes);
    if (runnerRoutes) router.use(`/runner/extensions/${manifest.id}`, runnerRoutes);
  }
  return router;
}
