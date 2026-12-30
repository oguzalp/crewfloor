import type { WebExtension } from './components/extensions/installed';

/**
 * #17: the extensions this web app has. Empty in Crewfloor itself; a distribution imports the web
 * parts of its extensions here (docs/EXTENSIONS.md).
 */
export const webExtensions: WebExtension[] = [];
