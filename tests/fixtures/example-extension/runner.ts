import os from 'node:os';
import type { RunnerExtension, RunnerExtensionContext } from '@crewfloor/runner/extension';
import manifest from './crewfloor-extension.json' with { type: 'json' };

const reportHost = async ({ report }: RunnerExtensionContext) => {
  await report('host', { hostname: os.hostname() });
};

export const exampleRunnerExtension: RunnerExtension = {
  manifest,
  scan: reportHost,
  commands: { scan: (_payload, context) => reportHost(context) },
};
