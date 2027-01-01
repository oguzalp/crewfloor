import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';

/** #276: what will stop the merge step, said before the work is done instead of after it. */
export function MergeProblem({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return (
    <p role="note" className="flex items-start gap-2 text-sm text-[var(--status-warn-text)]">
      <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
      <span>
        {text}{' '}
        <Link className="text-link" href="/settings/projects">
          Project settings
        </Link>
      </span>
    </p>
  );
}
