'use client';
import { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import type { AuthStatus } from '@crewfloor/shared';
import { useWorkspace } from './workspace';

/** Public demo only: says the data is fictional and the workspace is read-only. */
export function DemoBanner() {
  const { request } = useWorkspace();
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    request('/auth/status').then(
      (status: AuthStatus) => setDemo(!!status.demo),
      () => setDemo(false),
    );
  }, [request]);
  if (!demo) return null;
  return (
    <div
      role="note"
      className="flex items-center justify-center gap-2 border-b border-line bg-accent/10 px-4 py-1.5 text-center text-sm"
    >
      <Eye size={14} aria-hidden />
      <span>
        <strong>Live demo.</strong> The agents, tasks and runs are simulated: no real models, repos
        or costs. You can look around; changes are turned off.
      </span>
    </div>
  );
}
