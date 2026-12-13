// Writes docs/openapi.json from the route catalog in apps/api/src/openapi.ts (#82).
// `tests/openapi.test.ts` fails when the committed file is stale: run `pnpm api:docs`.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildOpenApi } from '../apps/api/src/openapi';

const target = path.resolve(import.meta.dirname, '../docs/openapi.json');
writeFileSync(target, JSON.stringify(buildOpenApi(), null, 2) + '\n');
console.log(`Wrote ${path.relative(process.cwd(), target)}`);
