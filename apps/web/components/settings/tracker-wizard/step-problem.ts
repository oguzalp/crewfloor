import { FILTER_LIMIT, LABEL_LIMITS } from '@crewfloor/shared';
import { filterLabels, type Draft } from './draft';

/** The first list with more entries than the API takes, or ''. */
function tooMany(d: Draft): string {
  const max = LABEL_LIMITS[d.kind as keyof typeof LABEL_LIMITS];
  if (max && filterLabels(d).length > max) return `Pick at most ${max} labels.`;
  if (d.excludeLabels.length > FILTER_LIMIT)
    return `Pick at most ${FILTER_LIMIT} labels to leave out.`;
  if (d.excludeStates.length > FILTER_LIMIT)
    return `Pick at most ${FILTER_LIMIT} states to leave out.`;
  if (d.statuses.length > FILTER_LIMIT) return `Pick at most ${FILTER_LIMIT} statuses.`;
  return '';
}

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
    const narrowed = d.match === 'every_issue' || d.labels.length || d.milestone;
    if (d.kind === 'github' && d.importMode === 'filter' && !narrowed)
      return 'Pick a label or a milestone, or import every open issue.';
    if (d.kind === 'notion' && !d.filterProperty !== !d.filterValue)
      return 'Pick the filter value too.';
    return tooMany(d);
  }
  return '';
}
