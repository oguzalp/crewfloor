import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');

describe('compose files pass the webhook sealing key (#47)', () => {
  it.each(['compose.yaml', 'deploy/compose.prod.yaml', 'deploy/compose.coolify.yaml'])(
    '%s',
    (file) => {
      const text = readFileSync(path.join(root, file), 'utf8');
      expect(text).toMatch(/CREWFLOOR_SECRET_KEY: \$\{CREWFLOOR_SECRET_KEY:-\}/);
    },
  );
});
