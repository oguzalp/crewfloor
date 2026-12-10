'use client';
import { Button } from '../ui/button';
import { PanelHeading } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { browserSpeak } from '../voice/speaker';

export function VoicePanel() {
  const { voice } = useWorkspace();
  return (
    <section className="panel">
      <PanelHeading title="Voice" />
      <div className="policy-list">
        <p className="subtle">
          Agents speak short updates in this browser: approvals, hand-offs, finished and failed
          runs, budget stops and merges. Silent agents never speak.
        </p>
        <Button variant="outline" aria-pressed={voice.on} onClick={() => voice.setOn(!voice.on)}>
          {voice.on ? 'Turn voice off' : 'Turn voice on'}
        </Button>
        <Button
          variant="outline"
          onClick={() => browserSpeak('Sage is waiting for your approval.', 'calm')}
        >
          Test voice
        </Button>
      </div>
    </section>
  );
}
