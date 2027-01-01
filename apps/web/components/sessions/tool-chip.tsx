import { formatTime } from '../../lib/format-date';
import type { ExternalSessionEvent } from '@crewfloor/shared';
import { Wrench } from 'lucide-react';
import { RequestPreviewView } from '../shell/request-preview-view';
import { resultText, toolPreview, toolSummary } from './tool-preview';

/** One tool use: closed it names the tool and its target; open it shows input and result. */
export function ToolChip({
  toolName,
  call,
  result,
}: {
  toolName: string;
  call?: ExternalSessionEvent;
  result?: ExternalSessionEvent;
}) {
  const preview = call ? toolPreview(toolName, call.text) : null;
  const summary = preview ? toolSummary(preview) : '';
  const output = result ? resultText(result.text) : '';
  const at = (call ?? result)?.at;
  return (
    <details className="session-tool">
      <summary>
        <Wrench size={12} />
        <strong>{toolName}</strong>
        {summary && summary !== toolName && <code>{summary}</code>}
        {!result && <span className="subtle">no result yet</span>}
        {result?.data?.isError === true && <span className="subtle">failed</span>}
        {at && <time>{formatTime(at)}</time>}
      </summary>
      {preview && (preview.body || preview.kind !== 'text') && (
        <RequestPreviewView preview={preview} />
      )}
      {result && (
        <>
          <small className="subtle">Result</small>
          <pre>{output || 'No output.'}</pre>
        </>
      )}
    </details>
  );
}
