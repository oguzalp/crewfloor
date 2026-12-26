type Row = Record<string, any>;

/** #189: marked quiet by the worker. A queued run can carry the mark too, for its offline runner. */
export const isQuiet = (run: Row) => run.status === 'running' && !!run.quietSince;

const clip = (text: string) => (text.length > 120 ? `${text.slice(0, 120)}…` : text);

/** What the run last did, from its events (oldest first), such as the command it started. */
export function lastActivity(events: Row[]) {
  const last = events
    .filter((e) => ['tool', 'message', 'status', 'session'].includes(e.type))
    .at(-1);
  if (!last) return null;
  if (last.type === 'message') return { text: 'it wrote a message', at: last.at as string };
  if (last.type !== 'tool') return { text: 'it reported its status', at: last.at as string };
  // A result names only the call it belongs to.
  const data =
    last.data.phase === 'started' || last.data.name
      ? last.data
      : (events.find(
          (e) => e.type === 'tool' && e.data.phase === 'started' && e.data.id === last.data.id,
        )?.data ?? last.data);
  const name = String(data.name || data.type || 'a tool');
  const detail = data.input?.command ?? data.command ?? data.input?.file_path;
  const what = typeof detail === 'string' && detail ? `${name} (${clip(detail)})` : name;
  const verb = last.data.phase === 'started' ? 'started' : 'finished';
  return { text: `it ${verb} ${what}`, at: last.at as string };
}
