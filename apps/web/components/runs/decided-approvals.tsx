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
