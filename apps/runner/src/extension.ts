/**
 * What extensions may import from the runner (#17), as `@crewfloor/runner/extension`. Everything
 * else in this folder can change without notice; a breaking change here raises
 * EXTENSION_API_VERSION.
 */
export { exec } from './workspace.js';
export type { RunnerExtension, RunnerExtensionContext } from './extensions.js';
