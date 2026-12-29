import { projectFromForm } from '../shell/lib/project-scope';

/**
 * Reads the launch body from a form rendered with <LaunchFields/>. With an agent the API takes
 * the runtime from the agent, so `provider` is omitted (a mismatch would be refused).
 */
export function launchFromForm(form: FormData) {
  const agentId = form.get('agentId');
  return {
    projectId: projectFromForm(form),
    ...(agentId ? { agentId } : { provider: form.get('provider') }),
    model: form.get('model') || '',
    prompt: form.get('prompt'),
    baseRef: form.get('baseRef') || 'HEAD',
    skillIds: form.getAll('skillIds'),
    ...(form.get('planFirst') ? { planFirst: true } : {}),
  };
}
