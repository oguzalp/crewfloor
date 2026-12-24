import { z } from 'zod';

/** #177: a run's Git diff as files, hunks and lines, and the notes a person leaves on them. */

export type DiffLine = {
  kind: 'add' | 'del' | 'ctx';
  text: string;
  /** Line number before the change; null on an added line. */
  old: number | null;
  /** Line number after the change; null on a removed line. */
  new: number | null;
};
export type DiffHunk = { header: string; lines: DiffLine[] };
export type DiffFile = {
  path: string;
  /** Where a renamed file was before. */
  oldPath: string | null;
  status: 'added' | 'deleted' | 'renamed' | 'modified';
  binary: boolean;
  added: number;
  removed: number;
  hunks: DiffHunk[];
};

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };

/** Git quotes a path with special characters like a C string, its bytes as octal. */
function unquote(raw: string) {
  if (!raw.startsWith('"') || !raw.endsWith('"') || raw.length < 2) return raw;
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (const [part, octal, char] of raw.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|[^\\]+/gs)) {
    if (octal) bytes.push(parseInt(octal, 8));
    else if (char) bytes.push(ESCAPES[char] ?? char.charCodeAt(0));
    else bytes.push(...encoder.encode(part));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** The path of a `---`/`+++` line, or null for `/dev/null`. Git ends a path with spaces by a tab. */
function sidePath(raw: string, prefix: 'a/' | 'b/') {
  const path = unquote(raw.replace(/\t.*$/, ''));
  if (path === '/dev/null') return null;
  return path.startsWith(prefix) ? path.slice(2) : path;
}

/** `diff --git a/x b/x`: only used when no other line names the file, so both sides are equal. */
function gitLinePath(rest: string) {
  if (rest.startsWith('"')) return unquote(rest.slice(0, rest.indexOf('" ') + 1)).slice(2);
  return rest.slice(2, (rest.length - 1) / 2);
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * Reads `git diff` output, plus what runners wrote for untracked files before #177: `+++ b/x` and
 * then `+` lines without a hunk header. Null when the text holds no file, such as "No diff". Hunks
 * are read by their counted lengths, so a removed line `-- x` never passes for a file header.
 */
export function parseDiff(text: string): DiffFile[] | null {
  const lines = text.split('\n');
  const files: DiffFile[] = [];
  let file = null as DiffFile | null;
  const start = (path: string) => {
    const next: DiffFile = {
      path,
      oldPath: null,
      status: 'modified',
      binary: false,
      added: 0,
      removed: 0,
      hunks: [],
    };
    file = next;
    files.push(next);
    return next;
  };
  const push = (hunk: DiffHunk, line: DiffLine) => {
    hunk.lines.push(line);
    if (line.kind === 'add') file!.added++;
    if (line.kind === 'del') file!.removed++;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith('diff --git ')) {
      start(gitLinePath(line.slice(11)));
      i++;
      continue;
    }
    if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      const from = sidePath(line.slice(4), 'a/');
      const to = sidePath(lines[i + 1]!.slice(4), 'b/');
      const current: DiffFile = file && !file.hunks.length ? file : start('');
      current.path = to ?? from ?? current.path;
      if (from === null) current.status = 'added';
      else if (to === null) current.status = 'deleted';
      i += 2;
      if (from === null && lines[i]?.startsWith('+')) {
        const hunk: DiffHunk = { header: '', lines: [] };
        current.hunks.push(hunk);
        for (let n = 1; lines[i]?.startsWith('+'); i++, n++)
          push(hunk, { kind: 'add', text: lines[i]!.slice(1), old: null, new: n });
      }
      continue;
    }
    const at = file && HUNK.exec(line);
    if (at) {
      const hunk: DiffHunk = { header: line, lines: [] };
      file!.hunks.push(hunk);
      let old = Number(at[1]);
      let next = Number(at[3]);
      const oldEnd = old + Number(at[2] ?? 1);
      const newEnd = next + Number(at[4] ?? 1);
      for (i++; i < lines.length && (old < oldEnd || next < newEnd); i++) {
        const raw = lines[i]!;
        if (raw.startsWith('\\')) continue;
        const kind = raw[0] === '+' ? 'add' : raw[0] === '-' ? 'del' : 'ctx';
        // An empty line is a context line whose trailing space was lost; at the end it is no line.
        if (kind === 'ctx' && raw[0] !== ' ' && (raw !== '' || i === lines.length - 1)) break;
        push(hunk, {
          kind,
          text: raw.slice(1),
          old: kind === 'add' ? null : old++,
          new: kind === 'del' ? null : next++,
        });
      }
      continue;
    }
    if (file) header(file, line);
    i++;
  }
  return files.length ? files : null;
}

/** The lines between `diff --git` and the first hunk. */
function header(file: DiffFile, line: string) {
  if (file.hunks.length) return;
  if (line.startsWith('new file mode')) file.status = 'added';
  else if (line.startsWith('deleted file mode')) file.status = 'deleted';
  else if (line.startsWith('rename from ')) {
    file.oldPath = unquote(line.slice(12));
    file.status = 'renamed';
  } else if (line.startsWith('rename to ')) file.path = unquote(line.slice(10));
  else if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true;
}

export const REVIEW_NOTES_MAX = 50;
/** The notes may have to become one task comment, which holds 30,000 characters. */
export const REVIEW_TEXT_MAX = 29000;

export const reviewNoteSchema = z
  .object({
    path: z.string().min(1).max(1000),
    // Null on both: a note on the whole file. `old` = the lines were removed.
    side: z.enum(['new', 'old']).default('new'),
    from: z.number().int().min(0).nullable().default(null),
    to: z.number().int().min(0).nullable().default(null),
    // The selected lines with their diff markers, so the agent finds them after lines moved.
    code: z.string().max(4000).default(''),
    note: z.string().trim().min(1, 'Write a note').max(5000),
  })
  .strict();
export type ReviewNote = z.infer<typeof reviewNoteSchema>;

export const reviewSchema = z
  .object({
    message: z.string().trim().max(5000).default(''),
    notes: z.array(reviewNoteSchema).min(1, 'Add a note first').max(REVIEW_NOTES_MAX),
  })
  .strict()
  .refine((r) => reviewText(r).length <= REVIEW_TEXT_MAX, {
    message: 'These notes are too long to send at once; send them in smaller parts',
  });
export type Review = z.infer<typeof reviewSchema>;

/** "lines 3–5", "line 3", "removed line 3"; empty for a note on the whole file. */
export function noteLines(n: Pick<ReviewNote, 'side' | 'from' | 'to'>) {
  if (n.from === null) return '';
  const range = n.to === null || n.to === n.from ? `line ${n.from}` : `lines ${n.from}–${n.to}`;
  return n.side === 'old' ? `removed ${range}` : range;
}

/** A fence longer than any run of backticks in the code, so the code cannot close it. */
function fenced(code: string) {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}diff\n${code}\n${fence}`;
}

/** The notes as Markdown, for the agent's prompt or a task comment. */
export function reviewText(r: { message: string; notes: ReviewNote[] }): string {
  const notes = r.notes.map((n, i) => {
    const lines = noteLines(n);
    const where = `${i + 1}. \`${n.path}\`${lines ? `, ${lines}` : ''}`;
    return [where, ...(n.code ? [fenced(n.code)] : []), n.note].join('\n\n');
  });
  return [...(r.message ? [r.message] : []), ...notes].join('\n\n');
}

/** Notes not sent yet, as the browser keeps them. `hunk` and `line` say where in the file one shows. */
export const reviewDraftSchema = z.object({
  message: z.string(),
  notes: z.array(
    reviewNoteSchema.extend({
      id: z.string(),
      hunk: z.number().int().nullable(),
      line: z.number().int().nullable(),
    }),
  ),
});
export type ReviewDraft = z.infer<typeof reviewDraftSchema>;
