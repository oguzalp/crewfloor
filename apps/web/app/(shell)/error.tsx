'use client';
import { useEffect } from 'react';
import { Button } from '../../components/ui/button';

/** A screen that failed to render: the rail and top bar stay, this pane offers a retry. */
export default function ShellError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="empty-state flex flex-col items-center gap-3 p-6" role="alert">
      <h2 className="text-lg font-medium">This screen hit an error</h2>
      <p className="subtle max-w-xl text-sm">{message}</p>
      <Button variant="outline" onClick={() => retry()}>
        Try again
      </Button>
    </div>
  );
}
