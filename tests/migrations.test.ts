import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const files = readdirSync(path.resolve(import.meta.dirname, '../apps/api/migrations'));
const versions = (direction: 'up' | 'down') =>
  files.filter((f) => f.endsWith(`.${direction}.sql`)).map((f) => f.slice(0, 4));

describe('migration files', () => {
  // The runner records only the number, so two files sharing one make `db:migrate` fail.
  it('give every up migration its own number', () => {
    const up = versions('up');
    expect(up.filter((v, i) => up.indexOf(v) !== i)).toEqual([]);
  });

  it('have one down file for each up file', () => {
    expect(versions('down').sort()).toEqual(versions('up').sort());
  });
});
