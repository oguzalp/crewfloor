/**
 * #226: an open task is part of the address (`/tasks?task=<id>`), on whichever page it was opened,
 * so it can be shared, Back closes it, and closing it leaves you where you were.
 */
export const taskHref = (id: string) => `/tasks?task=${encodeURIComponent(id)}`;

const withTask = (id: string | null) => {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('task', id);
  else url.searchParams.delete('task');
  return url.pathname + url.search + url.hash;
};

/** Next follows history changes, so useSearchParams() sees these without loading a page. */
export const openTask = (id: string) => window.history.pushState(null, '', withTask(id));
export const closeTask = () => window.history.replaceState(null, '', withTask(null));
