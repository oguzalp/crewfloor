import {
  reviewDraftSchema,
  type DiffFile,
  type ReviewDraft,
  type ReviewNote,
} from '@crewfloor/shared';

export type DraftNote = ReviewDraft['notes'][number];

export const emptyDraft: ReviewDraft = { message: '', notes: [] };
const key = (runId: string) => `crewfloor-review-${runId}`;

/** The run's unsent notes in this browser; none when nothing readable is stored. */
export function readDraft(runId: string): ReviewDraft {
  try {
    const parsed = reviewDraftSchema.safeParse(
      JSON.parse(localStorage.getItem(key(runId)) ?? 'null'),
    );
    return parsed.success ? parsed.data : emptyDraft;
  } catch {
    return emptyDraft;
  }
}

/** False when the browser refuses to store it: the notes then last only until a reload. */
export function saveDraft(runId: string, draft: ReviewDraft) {
  try {
    if (draft.notes.length || draft.message)
      localStorage.setItem(key(runId), JSON.stringify(draft));
    else localStorage.removeItem(key(runId));
    return true;
  } catch {
    return false;
  }
}

/** Lines `from`–`to` (indexes) of one hunk; null = the whole file. */
export type Selection = { hunk: number; from: number; to: number } | null;

const MARK = { add: '+', del: '-', ctx: ' ' };

/** What the agent gets about the selected lines: numbers after the change, else before it. */
export function anchorOf(file: DiffFile, at: Selection): Omit<ReviewNote, 'note'> {
  if (!at) return { path: file.path, side: 'new', from: null, to: null, code: '' };
  const lines = file.hunks[at.hunk]!.lines.slice(at.from, at.to + 1);
  const side = lines.some((l) => l.new !== null) ? 'new' : 'old';
  const numbers = lines.flatMap((l) => l[side] ?? []);
  let code = '';
  for (const l of lines) {
    const next = `${code}${code && '\n'}${MARK[l.kind]}${l.text}`;
    if (next.length > 4000) {
      code ||= next.slice(0, 4000);
      break;
    }
    code = next;
  }
  return { path: file.path, side, from: numbers[0]!, to: numbers.at(-1)!, code };
}
