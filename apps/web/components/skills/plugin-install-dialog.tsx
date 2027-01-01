'use client';
import { useState } from 'react';
import { PluginDetail } from './plugin-detail';
import { PluginSearch } from './plugin-search';

/** Find a plugin, look at it, choose who can use it, install it (#4). */
export function PluginInstallDialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  return chosen ? (
    <PluginDetail op="install" pluginId={chosen} onBack={() => setChosen(null)} onClose={onClose} />
  ) : (
    <PluginSearch query={query} onQuery={setQuery} onChoose={setChosen} onClose={onClose} />
  );
}
