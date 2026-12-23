'use client';
import { useEffect, useState } from 'react';
import { deliverablePreview, type Deliverable } from '@crewfloor/shared';
import { Markdown } from '../ui/markdown';
import { contentUrl } from './deliverable-list';

const SHOWN = 500_000;

/** Markdown, text and images open here; HTML, SVG, PDF and the rest are only downloaded. */
export function DeliverablePreview({ item: d }: { item: Deliverable }) {
  const kind = deliverablePreview(d.mime);
  const url = contentUrl(d);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (kind !== 'markdown' && kind !== 'text') return;
    const stop = new AbortController();
    fetch(url, { signal: stop.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`The server answered ${res.status}`);
        setText(await res.text());
      })
      .catch((e: Error) => !stop.signal.aborted && setError(e.message));
    return () => stop.abort();
  }, [kind, url]);

  if (!kind) return <p className="subtle">This type does not open here. Download it to view it.</p>;
  if (kind === 'image')
    // eslint-disable-next-line @next/next/no-img-element -- a private API file, not a static asset
    return <img src={url} alt={d.title ?? d.name} className="max-w-full self-center" />;
  if (error) return <p className="error-text">Could not open the file: {error}</p>;
  if (text === null) return <p className="subtle">Loading…</p>;
  const shown = text.slice(0, SHOWN);
  return (
    <div className="max-h-[55vh] overflow-auto rounded-md border border-line p-4">
      {kind === 'markdown' ? (
        <Markdown text={shown} />
      ) : (
        <pre className="text-sm whitespace-pre-wrap">{shown}</pre>
      )}
      {text.length > SHOWN && (
        <p className="subtle">Only the first part is shown. Download the file to read all of it.</p>
      )}
    </div>
  );
}
