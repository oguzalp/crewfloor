import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const sourceDir = path.resolve(import.meta.dirname, '../apps/api/src');

/** Every `METHOD /path` route literal in apps/api/src, relative to `/api/v1`. */
export function scannedRoutes() {
  const routes = new Set<string>();
  for (const file of readdirSync(sourceDir, { recursive: true }) as string[]) {
    // The demo's stories hold invented diffs, whose routes are text.
    if (!file.endsWith('.ts') || /^demo[\\/]stories-/.test(file)) continue;
    const text = readFileSync(path.join(sourceDir, file), 'utf8');
    for (const m of text.matchAll(/\b\w+\.(get|post|put|patch|delete)\(\s*'(\/[^']*)'/g))
      routes.add(`${m[1].toUpperCase()} ${m[2].replace(/^\/api\/v1(?=\/)/, '')}`);
  }
  return routes;
}
