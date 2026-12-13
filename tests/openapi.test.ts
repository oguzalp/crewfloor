import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOpenApi, documentedRoutes } from '../apps/api/src/openapi';
import { scannedRoutes } from './route-scan';

describe('REST API reference (#82)', () => {
  it('documents every route except the runner protocol, once', () => {
    const routes = [...scannedRoutes()].filter((r) => !r.split(' ')[1].startsWith('/runner/'));
    expect([...documentedRoutes].sort()).toEqual(routes.sort());
    expect(new Set(documentedRoutes).size).toBe(documentedRoutes.length);
  });

  it('is an OpenAPI 3.1 document with a role and token scope on every signed-in operation', () => {
    const doc = buildOpenApi();
    expect(doc.openapi).toBe('3.1.0');
    for (const [p, methods] of Object.entries(doc.paths))
      for (const [method, op] of Object.entries(methods) as [string, Record<string, unknown>][]) {
        if (Array.isArray(op.security) && op.security.length === 0) continue;
        expect(op['x-required-role'], `${method} ${p}`).toBeTruthy();
        expect(op['x-token-scope'], `${method} ${p}`).toBeTruthy();
      }
  });

  it('shows the schema a route validates as its request body', () => {
    const post = buildOpenApi().paths['/tasks'].post as {
      requestBody: { content: { 'application/json': { schema: { required: string[] } } } };
    };
    expect(post.requestBody.content['application/json'].schema.required).toEqual(['title']);
  });

  it('matches the committed docs/openapi.json (run pnpm api:docs)', () => {
    const committed = readFileSync(
      path.resolve(import.meta.dirname, '../docs/openapi.json'),
      'utf8',
    );
    expect(committed).toBe(JSON.stringify(buildOpenApi(), null, 2) + '\n');
  });
});
