import { credentialPaths } from './config.js';
import {
  browserCallAllowed,
  decide,
  UNATTENDED_DENIAL,
  type AdapterContext,
  type RunInput,
} from '@crewfloor/shared';

/** #109: one refused action in a line: the tool and, for a shell call, its command. */
export function describeAction(request: Record<string, unknown>) {
  const name = String(request.toolName ?? request.title ?? request.method ?? 'an action');
  const input = request.input as Record<string, unknown> | undefined;
  const command = typeof input?.command === 'string' ? input.command.trim().slice(0, 120) : '';
  return command ? `${name}: ${command}` : name;
}

/**
 * Answers `allow` and `deny` from the agent's permissions; only `ask` reaches `context.approve`
 * (the approval inbox). A deny emits its reason so the run shows why the provider was refused.
 */
export function withPermissions(
  permissions: RunInput['permissions'],
  context: AdapterContext,
  rules?: RunInput['commandRules'],
  browser?: RunInput['browser'],
): AdapterContext {
  return {
    ...context,
    approve: async (request) => {
      if (context.signal.aborted) return false;
      if (browserCallAllowed(browser, request, permissions?.write === 'allow')) return true;
      const { decision, reason } = decide(permissions, request, rules, credentialPaths());
      // An unattended workflow never waits in the inbox: what would ask is refused, visibly.
      if (decision === 'ask' && context.unattended) {
        await context.emit('error', {
          message: UNATTENDED_DENIAL,
          toolName: request.toolName ?? request.method,
        });
        context.onDenied?.(describeAction(request));
        return false;
      }
      if (decision === 'ask') return context.approve(request);
      if (decision === 'allow') return true;
      await context.emit('error', {
        message: `Permission denied: ${reason}`,
        toolName: request.toolName ?? request.method,
      });
      context.onDenied?.(describeAction(request));
      return false;
    },
    // A question from the agent always goes to the user: no permission category answers it.
    ...(context.answer
      ? {
          answer: async (request: Record<string, unknown>) =>
            context.signal.aborted ? null : context.answer!(request),
        }
      : {}),
  };
}
