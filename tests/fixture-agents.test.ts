import { describe, expect, it } from 'vitest';
import { isFixtureAgent } from './browser/fixture-agents';

describe('isFixtureAgent', () => {
  it('matches every agent name a browser spec generates', () => {
    // Fixed suffixes: a live Date.now() slice can be all letters, which is not matched on purpose.
    const [now, six, five] = ['mx4t4xqx', '7e5kwi', 'ta6xx'];
    const names = [
      ...['Desk', 'Sender', 'Target', 'Team 1', 'Team 2', 'Team 3'].map((p) => `${p} ${six}`),
      ...['Dev', 'Pin', 'Hold', 'Launch', 'Panel', 'Gate'].map((p) => `${p} ${six}`),
      ...['Sup', 'Lead', 'Copy'].map((p) => `${p} ${five}`),
      `Cal ${now}`,
      `Ctx ${now}`,
      `Chat${now}`.slice(0, 16),
      `Ceo${now}`,
      `Wf${now}`,
      'Voice11738149',
    ];
    expect(names.filter((name) => !isFixtureAgent(name))).toEqual([]);
  });

  it('leaves real agents that only look like fixtures alone', () => {
    const names = [
      'F0 Gate Agent',
      'Gate Agent',
      'Gate keeper',
      'Desk backup',
      'Team 1 backup',
      'Launch helper',
      'Lead coach',
      'Cal planning',
      'Chatassistant',
      'Wfreviewer',
      'Desk',
      'Desk 1',
      'Team 4 abc123',
      'Dev Lead',
      'Developer abc123',
      'dev abc123',
      'Gate abc1234',
      'Sup abc123',
      'Cal abc',
      'Chat bot',
      'Ceo',
      'CEO Assistant',
      'Workflow abc12345',
      'Voice assistant',
      ' Desk abc123',
      'Desk abc123 ',
    ];
    expect(names.filter(isFixtureAgent)).toEqual([]);
  });
});
