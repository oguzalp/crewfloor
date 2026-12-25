'use client';
import type { DoctorFinding } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { fixDiff } from './doctor';

export function FindingRow({
  finding: f,
  busy,
  onFix,
  onDismiss,
}: {
  finding: DoctorFinding;
  busy: boolean;
  onFix: () => void;
  onDismiss: () => void;
}) {
  return (
    <li data-testid="doctor-finding" className="flex flex-col gap-1 py-2">
      <div className="flex items-center gap-2">
        <span className={`badge ${f.severity === 'warn' ? 'review' : 'idle'}`}>
          {f.severity === 'warn' ? 'Warning' : 'Info'}
        </span>
        <span className="flex-1 text-sm">{f.title}</span>
        {f.fix.kind !== 'manual' && (
          <button className="text-button teal" disabled={busy} onClick={onFix}>
            Fix
          </button>
        )}
        {/* A workspace-wide finding has no agent whose change would end the dismissal. */}
        {f.agentId && (
          <button className="text-button" disabled={busy} onClick={onDismiss}>
            Dismiss
          </button>
        )}
      </div>
      <p className="font-mono text-xs text-muted break-words">
        {Object.entries(f.evidence)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' · ')}
      </p>
      {f.fix.kind === 'manual' && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">How to fix</summary>
          <ol className="list-decimal pl-5">
            {f.fix.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </details>
      )}
    </li>
  );
}

export function FixDialog({
  finding,
  busy,
  onClose,
  onApply,
}: {
  finding: DoctorFinding;
  busy: boolean;
  onClose: () => void;
  onApply: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Fix ${finding.agentName ?? ''}`.trim()}
      description={finding.title}
    >
      <div className="dialog-body">
        <table className="run-table">
          <thead>
            <tr>
              <th>Setting</th>
              <th>Now</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {fixDiff(finding)?.map((c) => (
              <tr key={c.field}>
                <td>{c.field}</td>
                <td className="font-mono">{c.before}</td>
                <td className="font-mono">{c.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={onApply}>
            Apply fix
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
