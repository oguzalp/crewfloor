import { useEffect, useState } from 'react';
import type { DiffFile } from '@crewfloor/shared';
import type { FileTokens } from '../../lib/diff-tokens';

/** The colours of an open file. The highlighter loads with the first file somebody opens. */
export function useFileTokens(file: DiffFile, open: boolean) {
  const [tokens, setTokens] = useState<FileTokens | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    import('../../lib/diff-highlight')
      .then((m) => m.highlightFile(file))
      .then(
        (next) => alive && setTokens(next),
        // Colours are an extra: when they cannot load, the lines stay readable as plain text.
        () => alive && setTokens(null),
      );
    return () => {
      alive = false;
    };
  }, [file, open]);
  return tokens;
}
