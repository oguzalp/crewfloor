'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Stethoscope } from 'lucide-react';
import type { DoctorReport } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';

/** One line in the agent editor: the agent's doctor suggestions, linking to Settings → Doctor. */
export function EditorHealth({ agentId, onOpen }: { agentId: string; onOpen: () => void }) {
  const { request } = useWorkspace();
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    // A failed check leaves the line out; the editor still works.
    request(`/doctor?agentId=${agentId}`).then(
      (r: DoctorReport) => setCount(r.findings.length),
      () => setCount(null),
    );
  }, [request, agentId]);
  if (count === null) return null;
  return (
    <p className="flex items-center gap-2 px-6 pt-3 text-sm text-muted">
      <Stethoscope size={14} />
      {count ? (
        <Link href={`/settings/doctor?agent=${agentId}`} onClick={onOpen}>
          {count === 1 ? '1 suggestion' : `${count} suggestions`}
        </Link>
      ) : (
        'No suggestions'
      )}
    </p>
  );
}
