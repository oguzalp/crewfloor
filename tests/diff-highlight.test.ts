import { describe, expect, it } from 'vitest';
import { parseDiff } from '../packages/shared/src/index';
import { highlightFile, languageOf } from '../apps/web/lib/diff-highlight';
import { tokensFor } from '../apps/web/lib/diff-tokens';

const parse = (path: string, body: string[]) =>
  parseDiff(
    [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...body, ''].join('\n'),
  )![0]!;

describe('diff colours', () => {
  it('knows a language by the file name', () => {
    const cases: Record<string, string | null> = {
      'src/a.ts': 'typescript',
      'classes/AccountService.cls': 'apex',
      'classes/AccountService.cls-meta.xml': 'xml',
      'aura/card/card.cmp': 'html',
      'deploy/Dockerfile': 'docker',
      'Dockerfile.web': 'docker',
      '.env.example': 'dotenv',
      'tsconfig.base.json': 'jsonc',
      Makefile: 'make',
      LICENSE: null,
      'a.unknown': null,
      'a.constructor': null,
    };
    for (const [path, language] of Object.entries(cases))
      expect([path, languageOf(path)]).toEqual([path, language]);
  });

  it('colours both sides and keeps every character', async () => {
    const file = parse('Tax.cls', [
      '@@ -1,3 +1,3 @@',
      ' public class Tax {\r',
      "-  String open = 'never closed;",
      '+  Integer rate = 20; // percent',
      ' }',
    ]);
    const tokens = (await highlightFile(file))![0]!;
    file.hunks[0]!.lines.forEach((l, i) => expect(tokensFor(tokens[i], l.text)).toBeTruthy());
    const colour = (line: number, text: string) =>
      tokens[line]!.find((t) => t.text.includes(text))!.color;
    expect(colour(0, 'class')).toMatch(/^light-dark\(#\w+, #\w+\)$/);
    // The unclosed string on the removed line does not swallow the added one.
    expect(colour(2, '20')).not.toBe(colour(1, 'never'));
    expect(colour(2, 'percent')).not.toBe(colour(2, '20'));
  });

  it('leaves unknown and very large files plain, and drops tokens of an older text', async () => {
    expect(await highlightFile(parse('LICENSE', ['@@ -0,0 +1,1 @@', '+x']))).toBeNull();
    const huge = parse('a.ts', ['@@ -0,0 +1,1 @@', `+${'x'.repeat(300_001)}`]);
    expect(await highlightFile(huge)).toBeNull();
    expect(tokensFor([{ text: 'old' }], 'new')).toBeUndefined();
  });
});
