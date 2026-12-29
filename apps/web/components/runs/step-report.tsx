'use client';
import type { StoredReport } from '@crewfloor/shared';
import { CopyButton } from '../ui/copy-button';
import { Markdown } from '../ui/markdown';

const statusLabels: Record<StoredReport['status'], { text: string; tone: string }> = {
  success: { text: 'Success', tone: 'done' },
  failed: { text: 'Failed', tone: 'failed' },
  blocked: { text: 'Blocked', tone: 'review' },
};
const lists = [
  ['warnings', 'Warnings'],
  ['assumptions', 'Assumptions'],
  ['questions', 'Open questions'],
  ['artifacts', 'Artifacts'],
] as const;
const sources: Record<StoredReport['source'], string> = {
  structured: 'structured output',
  handoff: 'handoff tool',
  text: 'status line',
};

/** The report as Markdown, to paste into a pull request, an issue or a message. */
export function reportMarkdown(report: StoredReport) {
  const parts = [`**${statusLabels[report.status].text}**`];
  if (report.summary) parts.push(report.summary);
  for (const [key, title] of lists)
    if (report[key]?.length)
      parts.push(
        `### ${title}\n\n${report[key].map((x) => `- ${x.replace(/\n/g, '\n  ')}`).join('\n')}`,
      );
  return parts.join('\n\n');
}

/** #106: the status a workflow step reported, with its warnings, assumptions and questions. */
export function StepReportSection({ report }: { report: StoredReport }) {
  const status = statusLabels[report.status];
  return (
    <section className="run-reply" aria-label="Step report">
      <h4 className="flex items-center gap-2 text-sm font-semibold">
        Step report <span className={`badge ${status.tone}`}>{status.text}</span>
        <small className="font-normal text-muted">from the {sources[report.source]}</small>
        <span className="ml-auto">
          <CopyButton text={reportMarkdown(report)} label="Copy step report as Markdown" />
        </span>
      </h4>
      {report.summary && <Markdown text={report.summary} />}
      {lists.map(([key, title]) =>
        report[key]?.length ? (
          <div key={key} className="text-sm">
            <h5 className="text-xs font-semibold text-muted">{title}</h5>
            <ul className="list-disc pl-5">
              {report[key].map((x, i) => (
                <li key={i}>
                  <Markdown text={x} className="text-sm" />
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
    </section>
  );
}
