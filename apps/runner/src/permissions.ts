import { decide, type AdapterContext, type RunInput } from '@crewfloor/shared';

/**
 * Answers `allow` and `deny` from the agent's permissions; only `ask` reaches `context.approve`
 * (the approval inbox). A deny emits its reason so the run shows why the provider was refused.
 */
export function withPermissions(
  permissions: RunInput['permissions'],
  context: AdapterContext,
): AdapterContext {
  return {
    ...context,
    approve: async (request) => {
      if (context.signal.aborted) return false;
      const { decision, reason } = decide(permissions, request);
      if (decision === 'ask') return context.approve(request);
      if (decision === 'allow') return true;
      await context.emit('error', {
        message: `Permission denied: ${reason}`,
        toolName: request.toolName ?? request.method,
      });
      return false;
    },
  };
}
