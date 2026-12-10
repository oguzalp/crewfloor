import { findingTarget, type DoctorFinding } from '@crewfloor/shared';

export type FixChange = { field: string; before: string; after: string };

/** What a finding's fix would change, read from the finding; null for manual findings. */
export function fixDiff({ fix, evidence }: DoctorFinding): FixChange[] | null {
  switch (fix.kind) {
    case 'patch':
      return Object.entries(fix.patch).map(([field, after]) => ({
        field: field === 'effort' ? 'Effort' : 'Model',
        before: String(evidence[field] ?? 'current'),
        after: String(after),
      }));
    case 'subagent-model':
      return [
        {
          field: `Subagent ${fix.slug} model`,
          before: `inherits ${evidence.model}`,
          after: fix.model,
        },
      ];
    case 'remove-mcp-grant':
      return [{ field: `MCP server ${fix.server}`, before: 'granted', after: 'removed' }];
    case 'unassign-skill':
      return [{ field: `Skill ${fix.slug}`, before: 'assigned', after: 'unassigned' }];
    case 'manual':
      return null;
  }
}

/** The body that names a finding in `POST /doctor/fix` and `/doctor/dismiss`. */
export const findingRef = (f: DoctorFinding) => ({
  ruleId: f.ruleId,
  agentId: f.agentId,
  target: findingTarget(f),
});

export const findingKey = (f: DoctorFinding) =>
  [f.ruleId, f.agentId ?? '', findingTarget(f) ?? '', f.title].join('|');
