export type DecidedApproval = {
  id: string;
  decision: string;
  resolvedAt: string | null;
  decidedBy: string | null;
  recorded: boolean;
  title: string;
};

/** #13: who allowed or refused each of the run's approvals. */
export function decisionLabel(a: DecidedApproval) {
  if (a.decision === 'expired') return 'Expired';
  const verb = a.decision === 'allow' ? 'Allowed' : 'Refused';
  if (a.decidedBy) return `${verb} by ${a.decidedBy}`;
  if (!a.recorded) return 'Decided before Crewfloor recorded who';
  return a.decision === 'allow' ? 'Allowed, no person recorded' : 'Refused automatically';
}

export function DecidedApprovals({ approvals }: { approvals?: DecidedApproval[] }) {
  if (!approvals?.length) return null;
  return (
    <section className="run-reply" aria-label="Approvals">
      <h4 className="text-sm font-semibold">Approvals</h4>
      <ul className="text-sm">
        {approvals.map((a) => (
          <li key={a.id} className="truncate">
            {decisionLabel(a)}
            {a.resolvedAt &&
              ` · ${new Date(a.resolvedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
            {` · ${a.title}`}
          </li>
        ))}
      </ul>
    </section>
  );
}
