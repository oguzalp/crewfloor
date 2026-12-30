import type { ApiExtension } from './extensions.js';

/**
 * #17: the extensions this build has. Empty in Crewfloor itself; a distribution imports its
 * extensions here (docs/EXTENSIONS.md). Nothing else in `apps/api` needs to change for one.
 */
export const apiExtensions: ApiExtension[] = [];
