import fs from 'node:fs/promises';
import path from 'node:path';
import { foreignRunError } from '@crewfloor/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// A 4xx that retrying cannot fix. Auth, throttling and timeouts are not about the event, except a
// 403 naming another runner's run (#67): that event is refused for good, so it must not block the rest.
export const isRejection = (e: unknown) =>
  e instanceof ApiError &&
  e.status >= 400 &&
  e.status < 500 &&
  (![401, 403, 408, 429].includes(e.status) ||
    (e.status === 403 && e.message.endsWith(foreignRunError)));

type Record = { file: string; event: any };

/**
 * Deliver outbox files in order, ten per request. A rejected batch is retried one event
 * at a time; rejected (or unreadable) files move to `rejectedDir` and are never re-sent.
 * Anything else (5xx, network, auth) throws and leaves every file in place.
 */
export async function flushOutbox(opts: {
  dir: string;
  rejectedDir: string;
  send: (events: unknown[]) => Promise<unknown>;
  report: (message: string) => void;
}) {
  const { dir, rejectedDir, send, report } = opts;
  const quarantine = async (file: string, reason: string) => {
    await fs.mkdir(rejectedDir, { recursive: true });
    await fs.writeFile(path.join(rejectedDir, file + '.reason'), reason, { mode: 0o600 });
    await fs.rename(path.join(dir, file), path.join(rejectedDir, file));
    report(`Quarantined ${file}: ${reason}`);
  };
  const records: Record[] = [];
  for (const file of (await fs.readdir(dir)).filter((x) => x.endsWith('.json'))) {
    try {
      records.push({ file, event: JSON.parse(await fs.readFile(path.join(dir, file), 'utf8')) });
    } catch {
      await quarantine(file, 'unreadable file');
    }
  }
  records.sort(
    (a, b) =>
      String(a.event.at).localeCompare(String(b.event.at)) ||
      Number(a.event.sequence) - Number(b.event.sequence),
  );
  const done = (r: Record) => fs.unlink(path.join(dir, r.file));
  // Ten bounded records remain below Express's 2 MB request limit.
  for (let i = 0; i < records.length; i += 10) {
    const batch = records.slice(i, i + 10);
    try {
      await send(batch.map((x) => x.event));
      for (const r of batch) await done(r);
    } catch (e) {
      if (!isRejection(e)) throw e;
      // The API commits events one by one and ignores repeats, so re-sending is safe.
      for (const r of batch) {
        try {
          await send([r.event]);
          await done(r);
        } catch (one) {
          if (!isRejection(one)) throw one;
          await quarantine(r.file, (one as Error).message);
        }
      }
    }
  }
}
