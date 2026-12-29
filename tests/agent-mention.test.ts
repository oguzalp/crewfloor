import { describe, expect, it } from 'vitest';
import { mentionQuery, suggestAgents } from '../apps/web/components/agents/mention';

const agents = ['Quinn', 'Linus', 'Ada Lovelace', 'Ada', 'Mei Lin'].map((name) => ({ name }));
const query = (text: string, caret = text.length) => mentionQuery(text, caret, agents);

describe('mentionQuery', () => {
  it('reads the name between a leading @ and the caret', () => {
    expect(query('@')).toBe('');
    expect(query('  @Li')).toBe('Li');
    expect(query('@Ada Lov')).toBe('Ada Lov');
    expect(query('@Lifix the login', 3)).toBe('Li');
  });
  it('is null without a leading @, before it, or on a later line', () => {
    expect(query('ask @Li')).toBeNull();
    expect(query('@Li', 0)).toBeNull();
    expect(query('@Li\nfix')).toBeNull();
  });
  it('leaves a finished mention alone when the caret goes back into it', () => {
    expect(query('@Linus fix it', 3)).toBeNull();
  });
});

describe('suggestAgents', () => {
  const names = (q: string) => suggestAgents(q, agents).map((a) => a.name);
  it('matches the start of any word, names that start with it first', () => {
    expect(names('li')).toEqual(['Linus', 'Mei Lin']);
    expect(names('ada ')).toEqual(['Ada Lovelace']);
    expect(names('nus')).toEqual([]);
  });
  it('lists every agent for a bare @', () => {
    expect(names('')).toEqual(['Ada', 'Ada Lovelace', 'Linus', 'Mei Lin', 'Quinn']);
  });
});
