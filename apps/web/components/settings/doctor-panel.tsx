'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Check, Stethoscope, X } from 'lucide-react';
import type { DoctorFinding, DoctorReport } from '@crewfloor/shared';
import { Empty, PanelHeading } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { findingKey, findingRef } from './doctor';
import { FindingRow, FixDialog } from './doctor-finding';

type Fixed = { activityId: string; title: string };

/** Settings → Doctor (#145c): findings by agent with Fix, Undo and Dismiss; `?agent=` narrows it. */
export function DoctorPanel() {
  const { request } = useWorkspace();
  const agentId = useSearchParams().get('agent');
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<DoctorFinding | null>(null);
  const [fixed, setFixed] = useState<Fixed | null>(null);
  const load = useCallback(
    () =>
      request(`/doctor${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`).then(
        (data: DoctorReport) => {
          setReport(data);
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [request, agentId],
  );
  useEffect(() => void load(), [load]);
  const run = async (call: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await call();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      await load();
    }
  };
  const applyFix = (f: DoctorFinding) =>
    run(async () => {
      setConfirming(null);
      const { activityId } = await request('/doctor/fix', findingRef(f));
      setFixed({ activityId, title: `Fixed: ${f.title}` });
    });
  const undo = ({ activityId }: Fixed) =>
    run(async () => {
      setFixed(null);
      await request('/doctor/undo', { activityId });
    });
  const dismiss = (f: DoctorFinding) =>
    run(async () => void (await request('/doctor/dismiss', findingRef(f))));

  const groups = new Map<string, DoctorFinding[]>();
  for (const f of report?.findings ?? []) {
    const name = f.agentName ?? (f.projectName ? `Project ${f.projectName}` : 'Workspace');
    groups.set(name, [...(groups.get(name) ?? []), f]);
  }
  return (
    <section className="panel">
      <PanelHeading title="Doctor" count={report?.findings.length} />
      {agentId && (
        <p className="subtle px-3">
          One agent only. <Link href="/settings/doctor">Show all agents</Link>
        </p>
      )}
      {error && (
        <p className="error-text px-3" role="alert">
          {error}
        </p>
      )}
      {!report && !error && <p className="subtle px-3">Checking agents…</p>}
      {report && !report.findings.length && (
        <Empty
          icon={Stethoscope}
          title="No suggestions"
          description="No agent uses settings that cost more tokens than they need."
        />
      )}
      {[...groups].map(([name, findings]) => (
        <div key={name} className="border-t border-line px-3 py-2">
          <h4 className="text-sm font-medium">{name}</h4>
          <ul className="flex flex-col">
            {findings.map((f) => (
              <FindingRow
                key={findingKey(f)}
                finding={f}
                busy={busy}
                onFix={() => setConfirming(f)}
                onDismiss={() => void dismiss(f)}
              />
            ))}
          </ul>
        </div>
      ))}
      {!!report?.skipped.length && (
        <div className="border-t border-line px-3 py-2">
          <h4 className="text-sm font-medium">Not checked</h4>
          <ul className="text-sm text-muted">
            {report.skipped.map((x) => (
              <li key={x.agentId}>
                {x.agentName}: {x.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="panel-footer">
        The doctor reads agent settings and recorded runs only; it never calls a provider.
      </div>
      {confirming && (
        <FixDialog
          finding={confirming}
          busy={busy}
          onClose={() => setConfirming(null)}
          onApply={() => void applyFix(confirming)}
        />
      )}
      {fixed && (
        <div
          className="fixed bottom-4 right-4 z-70 flex items-center gap-3 rounded-card bg-panel-2 px-4 py-2 text-sm shadow-lg"
          role="status"
        >
          <Check size={16} /> {fixed.title}
          <button className="text-button teal" disabled={busy} onClick={() => void undo(fixed)}>
            Undo
          </button>
          <button className="icon-button" aria-label="Close" onClick={() => setFixed(null)}>
            <X size={14} />
          </button>
        </div>
      )}
    </section>
  );
}
