import Link from 'next/link';
import type { CaptureLevel, ExternalSessionUsage } from '@crewfloor/shared';
import { ProviderIcon, StatusBadge } from '../shell/common';
import { Button } from '../ui/button';
import { relative } from '../shell/lib/format';
import { levelLabels } from './local-monitoring-provider';
import { contextText, usageText } from './session-timeline-model';

type Row = Record<string, any>;
const noData = <span className="subtle">no data</span>;

/** Who and where the session is, what it reports, and that control stays in the provider. */
export function SessionHeader({
  session,
  status,
  level,
  usage,
  onRemove,
}: {
  session: Row;
  status: string;
  level: CaptureLevel;
  /** Server totals over every stored item; null when nothing reported tokens. */
  usage: ExternalSessionUsage | null;
  /** #284: hides the session and deletes its captured content. */
  onRemove: () => void;
}) {
  const model = typeof session.data?.model === 'string' ? session.data.model : null;
  const context = contextText(session);
  return (
    <>
      <Link href="/sessions" className="text-sm text-muted">
        ← External sessions
      </Link>
      <div className="run-detail-header mt-3">
        <ProviderIcon name={session.provider} />
        <div>
          <h3>{session.title}</h3>
          {session.path && (
            <small className="font-mono" title={session.path}>
              {session.path}
            </small>
          )}
        </div>
        <StatusBadge status={status} />
        <Button variant="outline" size="sm" onClick={onRemove}>
          Remove
        </Button>
      </div>
      <dl className="session-facts">
        <dt>Model</dt>
        <dd>{model ?? noData}</dd>
        <dt>Last seen</dt>
        <dd>{relative(session.lastSeen)}</dd>
        <dt>Tokens</dt>
        <dd>{usage ? usageText(usage) : noData}</dd>
        <dt>Context</dt>
        <dd>{context ?? noData}</dd>
        <dt>Capture level</dt>
        <dd>{levelLabels[level]}</dd>
      </dl>
      <p className="subtle text-sm">Observation only · continue in the provider</p>
    </>
  );
}
