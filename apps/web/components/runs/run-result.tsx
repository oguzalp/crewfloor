'use client';
import { useMemo } from 'react';
import { parseDiff, type RunImage, type RunUsageSummary } from '@crewfloor/shared';
import { duration } from '../chat/chat-model';
import { pullRequest } from './conversation-model';
import { useRunFiles } from './run-files';
import { useImageViewer } from './run-images';
import { RunTests, type RunTestSuite } from './run-tests';
import { usageLines } from './run-usage';

type Row = Record<string, any>;

const titles: Record<string, string> = {
  completed: 'Finished',
  failed: 'Failed',
  cancelled: 'Stopped',
  interrupted: 'Interrupted',
};

function nextStep(run: Row, files: number, link: string | null) {
  if (run.input?.workflowInstanceId) return 'The workflow decides what happens next.';
  if (run.status === 'interrupted')
    return 'Look at the files first. Crewfloor never repeats an interrupted run by itself.';
  if (run.status !== 'completed') return 'Read what went wrong, then continue or retry.';
  if (link) return 'Review the pull request.';
  if (files) return 'Check the changes, then send a follow-up or use them.';
  return 'Send a follow-up if something is missing.';
}

/** What an ended run came to, so nobody has to read the conversation for it (#221). */
export function RunResult({
  run,
  events,
  usage,
  tests,
  images,
}: {
  run: Row;
  events: Row[];
  usage?: RunUsageSummary;
  tests?: RunTestSuite[];
  images?: RunImage[];
}) {
  const diff: string = events.filter((e) => e.type === 'artifact').at(-1)?.data.text ?? '';
  const files = useMemo(() => parseDiff(diff) ?? [], [diff]);
  const { open } = useRunFiles();
  const showImage = useImageViewer();
  const link = pullRequest(run);
  const sum = (key: 'added' | 'removed') => files.reduce((n, f) => n + f[key], 0);
  const costs = usageLines(usage)?.map((l) => l.cost);
  return (
    <section className="run-reply run-result" aria-label="Result">
      <h4 className="text-sm font-semibold">{titles[run.status] ?? 'Result'}</h4>
      <dl>
        {!!images?.length && (
          <>
            <dt>Screenshots</dt>
            <dd>
              {images.length}{' '}
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() => showImage(images[0].id)}
              >
                View all
              </button>
            </dd>
          </>
        )}
        {run.imagesRemovedAt && (
          <>
            <dt>Screenshots</dt>
            <dd>Removed after the retention time</dd>
          </>
        )}
        <dt>Files changed</dt>
        <dd>
          {files.length ? (
            <>
              {files.length} <span className="diff-count-add">+{sum('added')}</span>{' '}
              <span className="diff-count-del">−{sum('removed')}</span>{' '}
              <button type="button" className="text-accent hover:underline" onClick={() => open()}>
                View changes
              </button>
            </>
          ) : (
            'None reported'
          )}
        </dd>
        {link && (
          <>
            <dt>Pull request</dt>
            <dd>
              <a
                href={link}
                target="_blank"
                rel="noreferrer"
                className="text-accent hover:underline"
              >
                {link.replace(/^https?:\/\/[^/]+\//, '')}
              </a>
            </dd>
          </>
        )}
        <dt>Time and cost</dt>
        <dd>
          {duration(run as Parameters<typeof duration>[0])}
          {' · '}
          {costs?.length ? costs.join(' + ') : 'no usage reported'}
        </dd>
        <dt>Next step</dt>
        <dd>{nextStep(run, files.length, link)}</dd>
      </dl>
      <RunTests tests={tests} />
    </section>
  );
}
