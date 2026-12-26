'use client';
import { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import type { AvailableModel, MyModel } from '@crewfloor/shared';
import { ModelOption } from '../agents/model-option';
import { useWorkspace } from '../shell/workspace';
import { Dialog } from '../ui/dialog';
import { providerNames, searchAvailable } from './my-models';

/** Searches the lists of every connected provider at once; a pick adds the model (#204). */
export function AddModelDialog({
  mine,
  onClose,
  onAdded,
}: {
  mine: MyModel[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const { act, request } = useWorkspace();
  const [models, setModels] = useState<AvailableModel[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    let alive = true;
    request('/models/available').then(
      (data: { models: AvailableModel[] }) => alive && (setModels(data.models), setError('')),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [request]);
  const found = searchAvailable(models ?? [], mine, search);
  const add = (m: AvailableModel) => {
    onClose();
    void act(async () => {
      await request('/models', { provider: m.provider, modelId: m.id, name: m.name });
      onAdded();
    }, 'Model added');
  };
  const note =
    error ||
    (!models
      ? 'Loading models…'
      : search.trim()
        ? !found.length && 'No other model matches.'
        : `Type to search ${models.length} models, for example "sonnet" or "deep".`);
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Add model"
      description="Searches the models of every provider you have connected."
    >
      <Command className="model-search" label="Add model" shouldFilter={false}>
        <Command.Input
          autoFocus
          placeholder="Search all models…"
          value={search}
          onValueChange={setSearch}
        />
        <Command.List>
          {found.map((m) => (
            <Command.Item
              key={`${m.provider}/${m.id}`}
              value={`${m.provider}/${m.id}`}
              onSelect={() => add(m)}
            >
              <ModelOption model={m} provider={providerNames[m.provider]} />
            </Command.Item>
          ))}
          {note && <p className="model-search-hint">{note}</p>}
        </Command.List>
      </Command>
    </Dialog>
  );
}
