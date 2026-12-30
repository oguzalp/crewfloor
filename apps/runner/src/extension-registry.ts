import type { RunnerExtension } from './extensions.js';

/**
 * #17: the extensions this runner has. Empty in Crewfloor itself; a distribution imports the runner
 * parts of its extensions here (docs/EXTENSIONS.md).
 */
export const runnerExtensions: RunnerExtension[] = [];
