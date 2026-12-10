'use client';
import { captureLevelSchema, type CaptureLevel } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { SelectField } from '../ui/select-field';
import { ProviderIcon } from '../shell/common';
import { useWorkspace } from '../shell/workspace';

export type MonitoredProvider = { id: 'claude' | 'codex' | 'cursor'; name: string; short: string };

export const levelLabels: Record<CaptureLevel, string> = {
  status: 'Status only',
  activity: 'Activity',
  full: 'Full transcript',
};

/** One provider row: enable or disable hooks, choose the capture level, delete stored content. */
export function LocalMonitoringProvider({
  provider,
  online,
}: {
  provider: MonitoredProvider;
  online: boolean;
}) {
  const { snapshot, act, loading, request } = useWorkspace();
  const runner = snapshot.settings.runner;
  const enabled = !!runner?.localObservation?.[provider.id];
  const parsed = captureLevelSchema.safeParse(runner?.localCapture?.[provider.id]);
  const level: CaptureLevel = parsed.success ? parsed.data : 'status';
  const changeLevel = (next: string) =>
    void act(
      () => request('/observation/local/capture', { provider: provider.id, level: next }),
      'Capture level change queued; it applies to new events',
    );
  const deleteContent = () => {
    if (confirm(`Delete all captured ${provider.name} prompts, tool content and replies?`))
      void act(
        () => request(`/observation/local/${provider.id}/content`, undefined, 'DELETE'),
        (result: { deleted: number }) => `Deleted ${result.deleted} captured items`,
      );
  };
  return (
    <div className="provider-setting">
      <ProviderIcon name={provider.id} small />
      <div>
        <h3>{provider.name}</h3>
        <p>{enabled ? 'Hooks installed · all local projects' : 'Monitoring disabled'}</p>
      </div>
      <SelectField
        aria-label={`${provider.name} capture level`}
        value={level}
        disabled={!online || loading}
        onChange={(e) => changeLevel(e.target.value)}
      >
        {Object.entries(levelLabels).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <Button variant="ghost" disabled={loading} onClick={deleteContent}>
        Delete captured content
      </Button>
      <Button
        variant="outline"
        disabled={!online || loading}
        onClick={() =>
          void act(
            () => request('/observation/local', { provider: provider.id, enabled: !enabled }),
            'Monitoring change queued; the host runner will apply it',
          )
        }
      >
        {enabled ? 'Disable' : 'Enable'} {provider.short}
      </Button>
    </div>
  );
}
