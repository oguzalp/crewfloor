type Row = Record<string, any>;

/** Only the counts that say something: done/total always, the rest when not zero. */
export function summary(count: (status: string) => number, total: number) {
  const parts = [`${count('done')}/${total} done`];
  for (const s of ['running', 'waiting', 'escalated']) if (count(s)) parts.push(`${count(s)} ${s}`);
  return parts.join(' · ');
}

/** #222: nothing runs, and the rest waits for finished tasks a person has to look at first. */
export const waitsForReview = ({ status, counts }: Row) =>
  status === 'running' && !!counts.pending && !counts.running && !counts.waiting;
