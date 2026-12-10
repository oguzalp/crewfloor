import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { request } from '@playwright/test';
import { terminal } from '../../packages/shared/src/index';
import { isFixtureAgent } from './fixture-agents';
import { signIn } from '../../scripts/sign-in.mjs';

const fromEnvFile = (name: string) =>
  process.env[name] ||
  new RegExp(`^${name}=(.*)$`, 'm').exec(fs.readFileSync('.env', 'utf8'))?.[1] ||
  '';

/**
 * Ends every fixture run the suite (or an interrupted earlier one) left in the dev database, so
 * they never hold the two execution slots. No runner ends them: they are fixtures. Then archives
 * leftover spec agents, so they do not fill the office desks on the next run (#172).
 */
export default async function teardown() {
  const baseURL = process.env.WEB_URL || 'http://127.0.0.1:4321';
  const api = await request.newContext({ baseURL, extraHTTPHeaders: await signIn(baseURL) });
  try {
    const state = await (await api.get('/api/v1/state')).json();
    const stuck = (state.runs as { id: string; status: string; prompt: string }[]).filter(
      (run) => !terminal(run.status) && run.prompt.endsWith('fixture; do not execute'),
    );
    for (const run of stuck) {
      // Cancels a queued run outright; an active one only gets a command no runner will take.
      await api.post(`/api/v1/runs/${run.id}/cancel`, { data: {} });
      // A terminal status closes its approvals; canTransition makes it a no-op on a cancelled run.
      await api.post('/api/v1/runner/events', {
        headers: { Authorization: `Bearer ${fromEnvFile('RUNNER_TOKEN')}` },
        data: [
          {
            id: randomUUID(),
            runId: run.id,
            sourceId: randomUUID(),
            sequence: 0,
            type: 'status',
            data: { status: 'cancelled' },
            at: new Date().toISOString(),
          },
        ],
      });
    }
    const agents = state.agents as { id: string; name: string; archivedAt: string | null }[];
    for (const agent of agents.filter((a) => !a.archivedAt && isFixtureAgent(a.name))) {
      // DELETE archives: runs keep their agent.
      const archived = await api.delete(`/api/v1/agents/${agent.id}`);
      if (!archived.ok()) throw new Error(`Teardown archive failed: ${archived.status()}`);
    }
  } finally {
    await api.dispose();
  }
}
