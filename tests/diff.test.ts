import { describe, expect, it } from 'vitest';
import {
  boundDiffData,
  noteLines,
  parseDiff,
  reviewSchema,
  reviewText,
  REVIEW_TEXT_MAX,
} from '../packages/shared/src/index';
import { anchorOf } from '../apps/web/components/runs/review-draft';

const note = (over: object = {}) => ({ path: 'a.ts', note: 'Change it', ...over });

describe('Run diff (#177)', () => {
  it('numbers the lines of every hunk and counts them', () => {
    const [file] = parseDiff(
      [
        'diff --git a/a.ts b/a.ts',
        'index 1..2 100644',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1,3 +1,3 @@ top',
        ' one',
        '-two',
        '+TWO',
        ' three',
        '@@ -10 +10,2 @@',
        ' ten',
        '+eleven',
        '',
      ].join('\n'),
    )!;
    expect(file).toMatchObject({ path: 'a.ts', status: 'modified', added: 2, removed: 1 });
    expect(file!.hunks[0]!.lines).toEqual([
      { kind: 'ctx', text: 'one', old: 1, new: 1 },
      { kind: 'del', text: 'two', old: 2, new: null },
      { kind: 'add', text: 'TWO', old: null, new: 2 },
      { kind: 'ctx', text: 'three', old: 3, new: 3 },
    ]);
    expect(file!.hunks[1]!.lines.at(-1)).toMatchObject({ text: 'eleven', new: 11 });
  });

  it('does not take changed lines that look like headers for headers', () => {
    const files = parseDiff(
      [
        'diff --git a/q.sql b/q.sql',
        '--- a/q.sql',
        '+++ b/q.sql',
        '@@ -1,2 +1,2 @@',
        '--- old comment',
        '-+++ x',
        '+++ new comment',
        '+diff --git a/x b/x',
        'diff --git a/z b/z',
        'deleted file mode 100644',
        '--- a/z',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-gone',
        '\\ No newline at end of file',
      ].join('\n'),
    )!;
    expect(files.map((f) => [f.path, f.status, f.added, f.removed])).toEqual([
      ['q.sql', 'modified', 2, 2],
      ['z', 'deleted', 0, 1],
    ]);
    expect(files[0]!.hunks[0]!.lines[0]).toMatchObject({ kind: 'del', text: '-- old comment' });
  });

  it('reads renames, binary files, quoted and spaced paths, and an unchanged mode', () => {
    const files = parseDiff(
      [
        'diff --git a/old.ts b/new.ts',
        'similarity index 100%',
        'rename from old.ts',
        'rename to new.ts',
        'diff --git a/logo.png b/logo.png',
        'new file mode 100644',
        'Binary files /dev/null and b/logo.png differ',
        'diff --git "a/\\303\\274.md" "b/\\303\\274.md"',
        '--- "a/\\303\\274.md"',
        '+++ "b/\\303\\274.md"',
        '@@ -1 +1 @@',
        '-a',
        '+b',
        'diff --git a/my file.md b/my file.md',
        '--- a/my file.md\t',
        '+++ b/my file.md\t',
        '@@ -1 +1 @@',
        '-a',
        '+b',
        'diff --git a/run.sh b/run.sh',
        'old mode 100644',
        'new mode 100755',
      ].join('\n'),
    )!;
    expect(files.map((f) => [f.path, f.oldPath, f.status, f.binary])).toEqual([
      ['new.ts', 'old.ts', 'renamed', false],
      ['logo.png', null, 'added', true],
      ['ü.md', null, 'modified', false],
      ['my file.md', null, 'modified', false],
      ['run.sh', null, 'modified', false],
    ]);
  });

  it('reads the untracked files older runs stored without a hunk header', () => {
    const files = parseDiff(
      'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\n' +
        '\n--- /dev/null\n+++ b/new.txt\n+one\n+two\n+\n' +
        '\n--- /dev/null\n+++ b/other.txt\n+three\n',
    )!;
    expect(files.map((f) => [f.path, f.status, f.added])).toEqual([
      ['a', 'modified', 1],
      ['new.txt', 'added', 3],
      ['other.txt', 'added', 1],
    ]);
    expect(files[1]!.hunks[0]!.lines[1]).toEqual({ kind: 'add', text: 'two', old: null, new: 2 });
  });

  it('keeps what a cut diff still holds, and is null without a file', () => {
    const [file] = parseDiff('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,9 +1,9 @@\n one\n-tw')!;
    expect(file!.hunks[0]!.lines).toHaveLength(2);
    expect(parseDiff('Non-Git workspace: no Git diff available')).toBeNull();
    expect(parseDiff('')).toBeNull();
  });

  it('anchors a selection to the numbers after the change, or before it when all were removed', () => {
    const [file] = parseDiff(
      'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -5,3 +5,2 @@\n one\n-two\n-three\n+TWO\n',
    )!;
    expect(anchorOf(file!, { hunk: 0, from: 0, to: 3 })).toEqual({
      path: 'a',
      side: 'new',
      from: 5,
      to: 6,
      code: ' one\n-two\n-three\n+TWO',
    });
    expect(anchorOf(file!, { hunk: 0, from: 1, to: 2 })).toMatchObject({
      side: 'old',
      from: 6,
      to: 7,
    });
    expect(anchorOf(file!, null)).toMatchObject({ from: null, code: '' });
  });

  it('writes the notes with path, lines and code that cannot close its fence', () => {
    const review = reviewSchema.parse({
      message: 'Nearly there',
      notes: [
        note({ from: 3, to: 5, code: '+```\n+x' }),
        note({ path: 'b.ts', side: 'old', from: 7, to: 7 }),
        note({ path: 'c.ts' }),
      ],
    });
    const text = reviewText(review);
    expect(text).toContain('Nearly there\n\n1. `a.ts`, lines 3–5\n\n````diff\n+```\n+x\n````');
    expect(text).toContain('2. `b.ts`, removed line 7\n\nChange it');
    expect(text).toContain('3. `c.ts`\n\nChange it');
    expect(noteLines({ side: 'new', from: null, to: null })).toBe('');
  });

  it('refuses no notes, 51 notes, and more text than a task comment holds', () => {
    expect(reviewSchema.safeParse({ notes: [] }).success).toBe(false);
    expect(reviewSchema.safeParse({ notes: Array(51).fill(note()) }).success).toBe(false);
    const long = Array(7).fill(note({ note: 'x'.repeat(5000) }));
    expect(7 * 5000).toBeGreaterThan(REVIEW_TEXT_MAX);
    expect(reviewSchema.safeParse({ notes: long }).error?.issues[0]?.message).toContain('too long');
  });

  it('keeps a 500 KB diff whole and cuts one that would not fit a request', () => {
    const text = 'a'.repeat(500000);
    expect(boundDiffData({ kind: 'diff', text })).toEqual({ kind: 'diff', text });
    const wide = boundDiffData({ kind: 'diff', text: '😀'.repeat(250000), files: [] });
    expect(wide.truncated).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(wide)).length).toBeLessThan(810000);
  });
});
