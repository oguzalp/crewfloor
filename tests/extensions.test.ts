import { describe, expect, it } from 'vitest';
import { EXTENSION_API_VERSION, loadExtensions } from '../packages/shared/src';
import { requiredRole, tokenScopeFor } from '../apps/api/src/roles';

const manifest = { id: 'notes', name: 'Notes', version: '1.0.0', apiVersion: 1 };
const load = (...list: unknown[]) => loadExtensions(list.map((x) => ({ manifest: x })));

describe('extension manifests (#17)', () => {
  it('loads a valid one and fills in what it leaves out', () => {
    expect(load(manifest)[0].manifest).toEqual({ ...manifest, description: '' });
    expect(load()).toEqual([]);
  });
  it('names the extension that is damaged, incompatible or there twice', () => {
    expect(() => load({ ...manifest, version: 'one' })).toThrow(/Extension notes: version/);
    expect(() => load(null)).toThrow(/Extension \(no id\)/);
    expect(() => load({ ...manifest, apiVersion: EXTENSION_API_VERSION + 1 })).toThrow(
      /Extension notes 1\.0\.0 is written for extension API 2/,
    );
    expect(() => load(manifest, manifest)).toThrow(/registered twice/);
  });
  it('refuses ids that could leave their folder or share a schema', () => {
    for (const id of ['../x', 'a_b', 'A', 'a--b', '-a', 'a-', ''])
      expect(() => load({ ...manifest, id }), id).toThrow();
  });
});

describe('extension routes (#17)', () => {
  it('reads need a viewer, writes an admin and never an API token', () => {
    expect(requiredRole('GET', '/extensions/notes/x')).toBe('viewer');
    expect(tokenScopeFor('GET', '/extensions/notes/x')).toBe('read');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(requiredRole(method, '/extensions/notes/x')).toBe('admin');
      expect(tokenScopeFor(method, '/extensions/notes/x')).toBe('never');
    }
  });
});
