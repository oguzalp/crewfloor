import { describe, expect, it } from 'vitest';
import { GAP_X, NODE_WIDTH, ROOT_ID, layoutOrg } from '../apps/web/components/agents/org-layout';

const at = (r: ReturnType<typeof layoutOrg>, id: string) => r.positions.find((p) => p.id === id)!;

describe('org chart layout (#189)', () => {
  it('puts agents with no manager under You and centres a parent over its reports', () => {
    const r = layoutOrg([
      { id: 'lead' },
      { id: 'dev1', reportsTo: 'lead' },
      { id: 'dev2', reportsTo: 'lead' },
      { id: 'solo' },
    ]);
    expect(r.edges.map((e) => e.id).sort()).toEqual(
      ['lead->dev1', 'lead->dev2', `${ROOT_ID}->lead`, `${ROOT_ID}->solo`].sort(),
    );
    expect(at(r, 'dev1').depth).toBe(2);
    expect(at(r, 'dev2').x - at(r, 'dev1').x).toBe(NODE_WIDTH + GAP_X);
    expect(at(r, 'lead').x).toBe((at(r, 'dev1').x + at(r, 'dev2').x) / 2);
  });

  it('treats an unknown manager as no manager', () => {
    const r = layoutOrg([{ id: 'a', reportsTo: 'gone' }]);
    expect(r.edges).toEqual([{ id: `${ROOT_ID}->a`, source: ROOT_ID, target: 'a' }]);
  });

  it('places every agent once, even in a reporting cycle', () => {
    const r = layoutOrg([
      { id: 'a', reportsTo: 'b' },
      { id: 'b', reportsTo: 'a' },
    ]);
    expect(r.positions.map((p) => p.id).sort()).toEqual(['a', 'b', ROOT_ID]);
  });

  it('never overlaps nodes on the same row', () => {
    const agents = Array.from({ length: 12 }, (_, i) => ({
      id: `n${i}`,
      reportsTo: i ? `n${Math.floor((i - 1) / 3)}` : null,
    }));
    const r = layoutOrg(agents);
    const rows = new Map<number, number[]>();
    r.positions.forEach((p) => rows.set(p.depth, [...(rows.get(p.depth) ?? []), p.x]));
    for (const xs of rows.values()) {
      xs.sort((a, b) => a - b);
      xs.slice(1).forEach((x, i) => expect(x - xs[i]).toBeGreaterThanOrEqual(NODE_WIDTH));
    }
  });
});
