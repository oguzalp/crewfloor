import { useEffect, useState } from 'react';
import type { UsageGroup, UsageReport } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';

const tokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** "14.2k tokens · cache hit 82 %" from measured usage; null before any run reported. */
export function contextText(g?: UsageGroup) {
  if (g?.baselineContextTokensMedian == null) return null;
  const hit = g.cacheHitRatio == null ? '' : ` · cache hit ${Math.round(g.cacheHitRatio * 100)} %`;
  return `${tokens(g.baselineContextTokensMedian)} tokens${hit}`;
}

/** What this agent's setup costs before any work, from its last 20 runs (#144). */
export function ContextCost({ agentId }: { agentId: string | null }) {
  const { request } = useWorkspace();
  const [text, setText] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!agentId) return;
    const from = encodeURIComponent(new Date(Date.now() - 300 * 864e5).toISOString());
    request(`/usage?groupBy=agent&from=${from}`).then(
      (r: UsageReport) => setText(contextText(r.groups.find((g) => g.key === agentId))),
      () => setText(null),
    );
  }, [request, agentId]);
  if (!agentId || text === undefined) return null;
  return (
    <p className="mb-3 text-sm text-muted" data-testid="context-cost">
      Context per run: {text ?? 'No runs yet'}
    </p>
  );
}
