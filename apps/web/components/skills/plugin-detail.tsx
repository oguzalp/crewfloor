'use client';
import { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { isHeavyPlugin, pluginListName, type PluginPreview } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Switch } from '../ui/switch';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { PluginAccessFields, type PluginAccess } from './plugin-access-fields';
import { contentsSummary } from './plugin-format';
import { pluginJob } from './plugin-job';

type Props = {
  pluginId: string;
  /** An update keeps who can use the plugin, so it does not ask again. */
  op: 'install' | 'update';
  onBack?: () => void;
  onClose: () => void;
};

function usePreview(pluginId: string) {
  const { request } = useWorkspace();
  const [preview, setPreview] = useState<PluginPreview | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    const stop = new AbortController();
    pluginJob(request, { op: 'inspect', pluginId }, stop.signal).then(
      (result) => setPreview(result.preview),
      (e: Error) => {
        if (!stop.signal.aborted) setFailed(e.message);
      },
    );
    return () => stop.abort();
  }, [request, pluginId]);
  return { preview, failed };
}

/** What a plugin brings and runs, read from its files; nothing is installed until the person says so. */
export function PluginDetail(props: Props) {
  const { preview, failed } = usePreview(props.pluginId);
  const name = props.pluginId.slice(0, props.pluginId.lastIndexOf('@'));
  if (preview) return <Confirm {...props} name={name} preview={preview} />;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && props.onClose()}
      title={`${props.op === 'install' ? 'Install' : 'Update'} ${name}`}
      description="Crewfloor shows what the plugin contains before it is installed."
    >
      <div className="dialog-body">
        {failed ? (
          <p role="alert" className="error-text">
            {failed}
          </p>
        ) : (
          <p role="status" className="text-sm text-muted">
            Reading what this plugin contains…
          </p>
        )}
        {props.onBack && (
          <div className="dialog-actions">
            <Button variant="ghost" onClick={props.onBack}>
              Back to the list
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function Confirm({
  pluginId,
  op,
  name,
  preview,
  onBack,
  onClose,
}: Props & { name: string; preview: PluginPreview }) {
  const { request } = useWorkspace();
  const [access, setAccess] = useState<PluginAccess>({ departmentIds: [], agentIds: [] });
  const [allAgents, setAllAgents] = useState(false);
  const installs = op === 'install';
  const light = !!preview.contents && !isHeavyPlugin(preview.contents);
  const seen = preview.seen;
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`${installs ? 'Install' : 'Update'} ${name}`}
      description={preview.description || 'The author gives no description.'}
      submitLabel={installs ? `Install ${name}` : `Update ${name}`}
      message={
        installs
          ? `${name} is installed. New runs of the chosen agents can use it.`
          : `${name} is up to date.`
      }
      onSubmit={() =>
        installs
          ? pluginJob(request, { op: 'install', pluginId, seen, access: { ...access, allAgents } })
          : pluginJob(request, { op: 'update', pluginId, seen })
      }
    >
      <Facts pluginId={pluginId} preview={preview} />
      {preview.runs.length > 0 && <Warning command={!preview.contents} />}
      {installs && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-md font-medium">Who can use it</legend>
          {light && (
            <label className="flex items-center gap-2 text-sm">
              <Switch aria-label="All agents" checked={allAgents} onChange={setAllAgents} />
              All agents
            </label>
          )}
          {!allAgents && <PluginAccessFields access={access} onChange={setAccess} />}
          <p className="text-sm text-muted">
            Each plugin adds a little to the cost of every run, so choose only agents that need it.
            Plugins load in Claude runs only. You can change this later with Access.
          </p>
        </fieldset>
      )}
      {onBack && (
        <Button type="button" variant="ghost" className="self-start" onClick={onBack}>
          Back to the list
        </Button>
      )}
    </FormDialog>
  );
}

function Facts({ pluginId, preview }: { pluginId: string; preview: PluginPreview }) {
  const list = pluginListName(pluginId.slice(pluginId.lastIndexOf('@') + 1));
  const rows = [
    ['From', preview.author ? `${preview.author}, in ${list}` : list],
    ['Version', preview.version ?? 'Known after the install'],
    [
      'Brings',
      preview.contents
        ? contentsSummary(preview.contents)
        : 'Known after the install, because a command makes this plugin',
    ],
    ['Installs on', 'The runner machine'],
  ];
  return (
    <dl className="grid grid-cols-[90px_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-md border border-line p-3 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted">{label}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
      <dt className="text-muted">Runs</dt>
      <dd>
        {preview.runs.length ? (
          <ul className="max-h-40 overflow-y-auto font-mono text-xs leading-relaxed">
            {preview.runs.map((command) => (
              <li key={command} className="break-all">
                {command}
              </li>
            ))}
          </ul>
        ) : (
          'Nothing, only instructions'
        )}
      </dd>
    </dl>
  );
}

const Warning = ({ command }: { command: boolean }) => (
  <p
    role="note"
    className="flex gap-3 rounded-md border border-status-waiting/40 bg-status-waiting/10 p-3 text-sm"
  >
    <TriangleAlert size={18} className="shrink-0 text-status-waiting" />
    <span>
      {command
        ? 'To install this plugin, the command above runs on the runner machine, with the same rights as the runner.'
        : 'This plugin runs programs on the runner machine, with the same rights as the runner.'}{' '}
      Install it only if you trust its author.
    </span>
  </p>
);
