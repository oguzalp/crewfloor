import type { NotificationEvent, NotificationFormat } from '@crewfloor/shared';

export const eventLabels: Record<NotificationEvent, { label: string; hint: string }> = {
  needs_you: {
    label: 'Needs you',
    hint: 'Approvals, questions, a stopped workflow, a budget limit',
  },
  run_failed: { label: 'Run failed', hint: 'A run failed or was interrupted' },
  workflow_done: { label: 'Workflow finished', hint: 'A task went through its whole workflow' },
  run_done: { label: 'Run finished', hint: 'Every run that completes; this can be many' },
};

export const formats: Record<
  NotificationFormat,
  { label: string; placeholder: string; hint: string }
> = {
  slack: {
    label: 'Slack',
    placeholder: 'https://hooks.slack.com/services/…',
    hint: 'The address of an incoming webhook in your Slack app.',
  },
  ntfy: {
    label: 'ntfy (phone)',
    placeholder: 'https://ntfy.sh/your-topic',
    hint: 'Anyone who knows the topic can read it on ntfy.sh, so pick one nobody can guess.',
  },
  json: {
    label: 'JSON',
    placeholder: 'https://example.com/hook',
    hint: 'Gets title, text, url and items as JSON.',
  },
};
