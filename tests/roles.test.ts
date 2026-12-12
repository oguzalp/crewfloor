import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { roles, type Role } from '../packages/shared/src';
import { requiredRole, roleAllows } from '../apps/api/src/roles';

// Every route in apps/api/src with the role it needs (#66). `public` and `/runner/` routes never
// reach the role check. A new route fails the scan below until it is added here.
const expected: Record<string, Role | 'public'> = {
  'GET /health': 'public',
  'GET /auth/status': 'public',
  'POST /auth/setup': 'public',
  'POST /auth/login': 'public',
  'GET /auth/invite/:token': 'public',
  'POST /auth/invite/:token': 'public',
  // Tracker webhooks (#68): the signature over the raw body is the credential.
  'POST /hooks/:sourceId': 'public',
  'POST /auth/logout': 'viewer',
  'POST /auth/password': 'viewer',
  'GET /auth/sessions': 'viewer',
  'DELETE /auth/sessions/:id': 'viewer',
  'POST /auth/sessions/revoke-others': 'viewer',
  'GET /audit': 'admin',
  'GET /state': 'viewer',
  'GET /events': 'viewer',
  'GET /usage': 'viewer',
  'GET /metrics/agents': 'viewer',
  'GET /doctor': 'viewer',
  'GET /agents': 'viewer',
  'GET /agents/:id': 'viewer',
  'GET /api-tokens': 'viewer',
  'GET /batches': 'viewer',
  'GET /batches/:id': 'viewer',
  'GET /budgets': 'viewer',
  'GET /budgets/policy': 'viewer',
  'GET /ceo/plans': 'viewer',
  'GET /connections': 'viewer',
  'GET /conversations': 'viewer',
  'GET /conversations/:id': 'viewer',
  'GET /departments': 'viewer',
  'GET /goals': 'viewer',
  'GET /mcp-servers': 'viewer',
  'GET /price-book': 'viewer',
  'GET /runs/:id': 'viewer',
  'GET /runs-archived': 'viewer',
  'GET /sessions/:id/events': 'viewer',
  'GET /skills/:id/revisions': 'viewer',
  'GET /task-sources': 'viewer',
  'GET /tasks/:id/comments': 'viewer',
  'GET /tasks/:id/failed-pushes': 'viewer',
  'GET /workflows': 'viewer',
  'GET /workflows/:id': 'viewer',
  'GET /workflows/:id/instances': 'viewer',
  'POST /settings/backup': 'owner',
  'GET /members': 'owner',
  'PATCH /members/:userId': 'owner',
  'DELETE /members/:userId': 'owner',
  'GET /invites': 'owner',
  'POST /invites': 'owner',
  'DELETE /invites/:id': 'owner',
  'POST /settings/restore': 'owner',
  'POST /agent-templates': 'admin',
  'POST /agents': 'admin',
  'POST /agents/hire': 'admin',
  'PATCH /agents/:id': 'admin',
  'DELETE /agents/:id': 'admin',
  'POST /agents/:id/restore': 'admin',
  'POST /departments': 'admin',
  'PATCH /departments/:id': 'admin',
  'DELETE /departments/:id': 'admin',
  'POST /connections': 'admin',
  'PATCH /connections/:id': 'admin',
  'DELETE /connections/:id': 'admin',
  'POST /connections/:id/test': 'admin',
  'POST /mcp-servers': 'admin',
  'PATCH /mcp-servers/:id': 'admin',
  'DELETE /mcp-servers/:id': 'admin',
  'PUT /mcp-servers/:id/access': 'admin',
  'POST /mcp-servers/:id/check': 'admin',
  'POST /mcp-servers/discover': 'admin',
  'POST /mcp-servers/import': 'admin',
  'PATCH /host-plugins/:id': 'admin',
  'PUT /host-plugins/:id/access': 'admin',
  'POST /host-plugins/discover': 'admin',
  'POST /skills': 'admin',
  'PUT /skills/:id': 'admin',
  'PUT /skills/:id/global': 'admin',
  'POST /skills/discover': 'admin',
  'POST /skills/import': 'admin',
  'PUT /settings/agents': 'admin',
  'PUT /settings/concurrency': 'admin',
  'PUT /settings/permission-defaults': 'admin',
  'PUT /settings/command-rule-defaults': 'admin',
  'POST /settings/retention': 'admin',
  'POST /budgets': 'admin',
  'PATCH /budgets/:id': 'admin',
  'DELETE /budgets/:id': 'admin',
  'PUT /budgets/policy': 'admin',
  'POST /price-book': 'admin',
  'POST /task-sources': 'admin',
  'PATCH /task-sources/:id': 'admin',
  'POST /task-sources/:id/import': 'admin',
  'POST /task-sources/:id/retry-pushes': 'admin',
  'POST /task-sources/:id/search': 'admin',
  'POST /task-sources/:id/sync-now': 'admin',
  'POST /task-sources/:id/archive': 'admin',
  'POST /task-sources/:id/unarchive': 'admin',
  'DELETE /task-sources/:id': 'admin',
  'POST /task-sources/discover': 'admin',
  'POST /task-sources/preview': 'admin',
  'POST /task-imports': 'admin',
  'POST /projects': 'admin',
  'PATCH /projects/:id': 'admin',
  'POST /projects/:id/archive': 'admin',
  'POST /projects/:id/unarchive': 'admin',
  'DELETE /projects/:id': 'admin',
  'POST /projects/:id/observe': 'admin',
  'GET /runners': 'viewer',
  'POST /runners': 'admin',
  'POST /runners/:id/default': 'admin',
  'POST /runners/:id/revoke': 'admin',
  'POST /schedules': 'admin',
  'PATCH /schedules/:id': 'admin',
  'DELETE /schedules/:id': 'admin',
  'POST /observation/local': 'admin',
  'POST /observation/local/capture': 'admin',
  'DELETE /observation/local/:provider/content': 'admin',
  'DELETE /sessions/:id': 'admin',
  'POST /sessions/remove-stale': 'admin',
  'POST /doctor/fix': 'admin',
  'POST /doctor/undo': 'admin',
  'POST /workflows': 'admin',
  'PUT /workflows/:id': 'admin',
  'DELETE /workflows/:id': 'admin',
  'POST /workflows/:id/enable': 'admin',
  'POST /workflows/:id/disable': 'admin',
  'POST /workflows/:id/archive': 'admin',
  'POST /workflows/:id/unarchive': 'admin',
  'POST /workflows/:id/instances': 'member',
  'POST /workflows/:id/instances/:iid/cancel': 'member',
  'POST /tasks': 'member',
  'PATCH /tasks/:id': 'member',
  'POST /tasks/:id/archive': 'member',
  'POST /tasks/:id/unarchive': 'member',
  'POST /tasks/archive-done': 'member',
  'DELETE /tasks/:id': 'member',
  'GET /tasks-archived': 'viewer',
  'POST /tasks/:id/comments': 'member',
  'PUT /tasks/:id/dependencies': 'member',
  'GET /tasks/:id/dependencies': 'viewer',
  'POST /tasks/:id/retry-pushes': 'member',
  'POST /runs': 'member',
  'POST /runs/:id/cancel': 'member',
  'POST /runs/:id/archive': 'member',
  'POST /runs/:id/unarchive': 'member',
  'POST /runs/archive-finished': 'member',
  'GET /runs-page': 'viewer',
  'POST /runs/:id/continue': 'member',
  'POST /runs/:id/retry': 'member',
  'POST /approvals/:id': 'member',
  'POST /conversations': 'member',
  'PATCH /conversations/:id': 'member',
  'POST /conversations/:id/messages': 'member',
  'POST /ceo/messages': 'member',
  'POST /ceo/plans/:id/confirm': 'member',
  'POST /ceo/plans/:id/dismiss': 'member',
  'POST /ceo/plans/:id/undo': 'member',
  'POST /batches': 'member',
  'POST /batches/:id/:action': 'member',
  'POST /goals': 'member',
  'PATCH /goals/:id': 'member',
  'DELETE /goals/:id': 'member',
  'POST /kill-switch': 'member',
  'POST /doctor/dismiss': 'member',
  'POST /api-tokens': 'member',
  'DELETE /api-tokens/:id': 'member',
};

const sourceDir = path.resolve(import.meta.dirname, '../apps/api/src');
function scannedRoutes() {
  const routes = new Set<string>();
  for (const file of readdirSync(sourceDir, { recursive: true }) as string[]) {
    if (!file.endsWith('.ts')) continue;
    const text = readFileSync(path.join(sourceDir, file), 'utf8');
    for (const m of text.matchAll(/\b\w+\.(get|post|put|patch|delete)\(\s*'(\/[^']*)'/g))
      routes.add(`${m[1].toUpperCase()} ${m[2].replace(/^\/api\/v1(?=\/)/, '')}`);
  }
  return routes;
}

describe('role policy', () => {
  it('has an expected role for every route in apps/api/src', () => {
    const routes = scannedRoutes();
    const missing = [...routes].filter(
      (r) => !(r in expected) && !r.split(' ')[1].startsWith('/runner/'),
    );
    expect(missing).toEqual([]);
    expect(routes.size).toBeGreaterThan(100);
  });

  it('gives each route the expected role', () => {
    for (const [route, role] of Object.entries(expected)) {
      if (role === 'public') continue;
      const [method, pattern] = route.split(' ');
      expect(requiredRole(method, pattern.replace(/:\w+/g, 'x')), route).toBe(role);
    }
  });

  it('ignores case and a trailing slash, as Express routing does', () => {
    expect(requiredRole('POST', '/Settings/Restore/')).toBe('owner');
    expect(requiredRole('post', '/SETTINGS/backup')).toBe('owner');
    expect(requiredRole('POST', '/Workflows/x/')).toBe('admin');
    expect(requiredRole('GET', '/Audit/')).toBe('admin');
    expect(requiredRole('GET', '/Members/')).toBe('owner');
    expect(requiredRole('HEAD', '/invites')).toBe('owner');
  });

  it('defaults an unknown write to member and an unknown read to viewer', () => {
    expect(requiredRole('POST', '/something-new')).toBe('member');
    expect(requiredRole('GET', '/something-new')).toBe('viewer');
  });

  it('ranks roles viewer < member < admin < owner', () => {
    const matrix = roles.map((role) => roles.map((needed) => roleAllows(role, needed)));
    expect(matrix).toEqual([
      [true, false, false, false],
      [true, true, false, false],
      [true, true, true, false],
      [true, true, true, true],
    ]);
  });
});
