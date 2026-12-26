'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, FolderGit2 } from 'lucide-react';
import { quietFor } from '@crewfloor/shared';
import { ProviderIcon, StatusBadge } from '../shell/common';
import { relative, short } from '../shell/lib/format';
import { isQuiet } from './quiet';

type Row = Record<string, any>;

// Ported from classic RunTable; a row opens /runs/<id> instead of the run modal.
export function RunTable({
  runs,
  projectName,
}: {
  runs: Row[];
  projectName: (id: string) => string;
}) {
  const router = useRouter();
  return (
    <div className="table-scroll">
      <table className="run-table">
        <thead>
          <tr>
            <th>Agent / task</th>
            <th>Project</th>
            <th>Status</th>
            <th>Updated</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.id} onClick={() => router.push(`/runs/${run.id}`)}>
              <td>
                <Link
                  className="run-name"
                  href={`/runs/${run.id}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <ProviderIcon name={run.provider} small />
                  <span>
                    <strong>{run.prompt}</strong>
                    <small>
                      {run.provider} <span>·</span> {short(run.id)}
                    </small>
                  </span>
                </Link>
              </td>
              <td>
                <span className="project-label">
                  <FolderGit2 size={13} />
                  {projectName(run.projectId)}
                </span>
              </td>
              <td>
                <StatusBadge status={run.status} />
                {isQuiet(run) && (
                  <small className="run-quiet">No activity for {quietFor(run.quietSince)}</small>
                )}
              </td>
              <td className="subtle nowrap">{relative(run.updatedAt)}</td>
              <td>
                <ArrowUpRight size={14} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!runs.length && <p className="no-results">No matching runs</p>}
    </div>
  );
}
