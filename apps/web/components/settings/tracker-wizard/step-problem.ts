import type { Draft } from './draft';

/** Why the step cannot be left yet, or '' when it can. `oauth`: the picked connection is a sign-in. */
export function stepProblem(step: number, d: Draft, oauth = false): string {
  if (step === 0) {
    if (!d.name.trim()) return 'Enter a name.';
    if (!d.connectionId) return 'Pick a connection.';
    if (!/^\d+$/.test(d.interval) || +d.interval < 1 || +d.interval > 1440)
      return 'Sync every 1 to 1440 minutes.';
    if (d.kind === 'jira' && !d.site.trim()) return 'Enter the Jira site.';
    if (d.kind === 'jira' && !oauth && !d.email.trim()) return 'Enter the account email.';
  }
  if (step === 1 && (!d.container || (d.kind === 'linear' && !d.projectId)))
    return 'Pick what to import from.';
  if (step === 2) {
    if (d.kind === 'github' && d.importMode === 'filter' && !d.labels.length && !d.milestone)
      return 'Pick a label or a milestone.';
    if (d.kind === 'notion' && !d.filterProperty !== !d.filterValue)
      return 'Pick the filter value too.';
  }
  return '';
}
