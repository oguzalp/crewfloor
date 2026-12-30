import type { EventRow } from '../shell/lib/event-stream';
import type { Snapshot } from '../shell/lib/snapshot';

type Row = Record<string, any>;
export type BenchFrame = {
  snapshot: Pick<
    Snapshot,
    'agents' | 'departments' | 'runs' | 'approvals' | 'sessions' | 'settings' | 'mcpServers'
  >;
  /** Newest first, like the shell's event window. */
  events: EventRow[];
};

export const BENCH = { agents: 60, departments: 8, guests: 10 } as const;
const departmentNames = [
  'Engineering',
  'QA',
  'Marketing',
  'Design',
  'Sales',
  'Support',
  'Research',
  'Operations',
];
// Each agent walks this loop, one step per tick, offset by its index so the floor never syncs up.
const CYCLE = 6;
// Ticks of events kept in the window: the gate passes each one once anyway.
const WINDOW = 5;
const HANDOFFS_PER_TICK = 3;
const TOOL = 'mcp__github__create_pull_request';

const agentId = (i: number) => `bench-agent-${i}`;
const runOf = (i: number, tick: number) => {
  const step = (tick + i) % CYCLE;
  const id = `bench-run-${i}-${Math.floor((tick + i) / CYCLE)}`;
  const failed = Math.floor((tick + i) / CYCLE) % 2 === 1;
  const status =
    step < 2 ? 'running' : step === 2 ? 'waiting_approval' : failed ? 'failed' : 'completed';
  return { id, step, status };
};

/**
 * The `/office?bench=60` fixture at script step `tick`: 60 agents in 8 departments, 10 guests,
 * runs cycling through working, tool, approval, done and failed, and a stream of hand-offs and
 * merges. Pure and client-only: nothing here is read from or written to the API.
 */
export function benchFrame(tick: number, now: number): BenchFrame {
  const at = new Date(now).toISOString();
  const departments = departmentNames.map((name, i) => ({ id: `bench-dept-${i}`, name, sort: i }));
  const agents: Row[] = [];
  const runs: Row[] = [];
  const approvals: Row[] = [];
  const sessions: Row[] = [];
  const events: EventRow[] = [];

  for (let i = 0; i < BENCH.agents; i++) {
    agents.push({
      id: agentId(i),
      name: `Agent ${i + 1}`,
      role: 'Developer',
      departmentId: departments[i % departments.length].id,
      createdAt: new Date(i * 1000).toISOString(),
      archivedAt: null,
    });
    // Every fifth agent stays idle so the floor is a realistic mix.
    if (i % 5 === 4) continue;
    const run = runOf(i, tick);
    runs.push({
      id: run.id,
      agentId: agentId(i),
      status: run.status,
      prompt: 'Bench run',
      updatedAt: at,
    });
    if (run.step === 2) {
      // Every other block of six agents: some waiting agent always hits its budget.
      const kind = Math.floor(i / CYCLE) % 2 === 0 ? 'budget' : 'permission';
      approvals.push({
        id: `bench-approval-${run.id}`,
        runId: run.id,
        request: { kind, title: 'Bench' },
      });
    }
    if (run.step === 1)
      events.push({
        id: `bench-tool-${run.id}`,
        runId: run.id,
        type: 'tool',
        data: { phase: 'started', name: TOOL },
        at,
      });
    if (run.step < 2 && i % 3 === 0)
      for (const n of [0, 1])
        sessions.push({
          id: `bench-sub-${run.id}-${n}`,
          managed: true,
          parentId: run.id,
          runId: run.id,
          status: 'running',
          title: `Subagent ${n + 1}`,
        });
  }

  for (let g = 0; g < BENCH.guests; g++)
    sessions.push({
      id: `bench-guest-${g}`,
      managed: false,
      parentId: null,
      evidence: 'hook',
      status: 'running',
      provider: 'claude',
      path: `/bench/project-${g}`,
      title: `Guest ${g + 1}`,
      lastSeen: at,
    });

  for (let t = tick; t > tick - WINDOW && t >= 0; t--) {
    for (let j = 0; j < HANDOFFS_PER_TICK; j++) {
      const from = (t * HANDOFFS_PER_TICK + j) % BENCH.agents;
      events.push({
        id: `bench-handoff-${t}-${j}`,
        runId: null,
        type: 'handoff',
        data: { fromAgentId: agentId(from), toAgentId: agentId((from + 7) % BENCH.agents) },
        at,
      });
    }
    const merger = t % BENCH.agents;
    events.push({
      id: `bench-merge-${t}`,
      runId: runOf(merger, t).id,
      type: 'artifact',
      data: { kind: 'merge' },
      at,
    });
  }

  return {
    snapshot: {
      agents,
      departments,
      runs,
      approvals,
      sessions,
      settings: {},
      mcpServers: [{ name: 'github', enabled: true, health: 'ok' }],
    },
    events,
  };
}
