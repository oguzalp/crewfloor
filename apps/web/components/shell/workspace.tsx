'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { request } from '../../lib/api';
import { useVoice } from '../voice/use-voice';
import { useEventStream } from './use-event-stream';
import { useStateRefresh } from './use-state-refresh';
import { setPanelOpen } from './lib/shell-prefs';
import type { EventRow } from './lib/activity';
import { emptySnapshot, type Snapshot } from './lib/snapshot';
export type { Snapshot };

type LaunchRequest = { taskId?: string; prompt?: string; agentId?: string };
export type PanelTab = 'activity' | 'agent' | 'approvals' | 'ceo' | 'changes' | 'details';

type Workspace = {
  snapshot: Snapshot;
  refresh: () => Promise<void>;
  auth: boolean | null;
  error: string;
  setError: (e: string) => void;
  notice: string;
  act: (fn: () => Promise<any>, message?: string | ((result: any) => string)) => Promise<void>;
  loading: boolean;
  openLaunch: (opts?: LaunchRequest) => void;
  launchRequest: LaunchRequest | null;
  closeLaunch: () => void;
  selectedProject: string | null;
  setSelectedProject: (id: string | null) => void;
  activity: EventRow[];
  live: boolean;
  request: typeof request;
  /** Null until one is chosen: a run's page then starts with its changes. */
  panelTab: PanelTab | null;
  setPanelTab: (tab: PanelTab) => void;
  /** The CEO run started by the last command bar Send, until its plan arrives. */
  ceoPendingRun: string | null;
  setCeoPendingRun: (runId: string | null) => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  panelDrawerOpen: boolean;
  setPanelDrawerOpen: (open: boolean) => void;
  /** The agent the side panel's Agent tab shows. */
  selectedAgentId: string | null;
  /** Shows the agent in the Agent tab; below 1100px the panel drawer opens. */
  selectAgent: (id: string) => void;
  /** The agent editor drawer: `agent: null` creates a new agent. */
  agentEditor: { agent: Snapshot['agents'][number] | null } | null;
  setAgentEditor: (editor: { agent: Snapshot['agents'][number] | null } | null) => void;
  voice: ReturnType<typeof useVoice>;
  /** Last refresh tick, used instead of a direct Date.now() call during render. */
  now: number;
};

const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [auth, setAuth] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [launchRequest, setLaunchRequest] = useState<LaunchRequest | null>(null);
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<PanelTab | null>(null);
  const [ceoPendingRun, setCeoPendingRun] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [panelDrawerOpen, setPanelDrawerOpen] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [agentEditor, setAgentEditor] = useState<Workspace['agentEditor']>(null);

  const [now, setNow] = useState(0);

  const { refresh, mount: mountRefresh } = useStateRefresh({ setSnapshot, setAuth, setError });

  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    // Deferred so the initial reads do not set state synchronously inside the effect body.
    const initial = setTimeout(() => {
      setSelectedProject(localStorage.getItem('am-selected-project'));
      setNow(Date.now());
      void refresh();
    }, 0);
    const timer = setInterval(() => {
      setNow(Date.now());
      void refresh();
    }, 5000);
    const unmount = mountRefresh();
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      unmount();
    };
  }, [refresh, mountRefresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  // Debounced like classic/manager.tsx: a burst of SSE events should trigger one /state refetch.
  const refreshDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const voice = useVoice(snapshot);
  const speakEvent = voice.onEvent;
  const onEvent = useCallback(
    (event: EventRow) => {
      speakEvent(event);
      if (refreshDebounceRef.current) return;
      refreshDebounceRef.current = setTimeout(() => {
        refreshDebounceRef.current = undefined;
        void refreshRef.current();
      }, 350);
    },
    [speakEvent],
  );
  useEffect(
    () => () => {
      if (refreshDebounceRef.current) clearTimeout(refreshDebounceRef.current);
    },
    [],
  );
  const { activity, live } = useEventStream(auth === true, onEvent);

  const act = useCallback(
    async (fn: () => Promise<any>, message?: string | ((result: any) => string)) => {
      setLoading(true);
      setError('');
      try {
        const result = await fn();
        await refresh();
        if (message) setNotice(typeof message === 'function' ? message(result) : message);
      } catch (e: any) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    },
    [refresh],
  );

  const value: Workspace = {
    snapshot,
    refresh,
    auth,
    error,
    setError,
    notice,
    act,
    loading,
    openLaunch: (opts) => setLaunchRequest(opts || {}),
    launchRequest,
    closeLaunch: () => setLaunchRequest(null),
    selectedProject,
    setSelectedProject,
    activity,
    live,
    request,
    panelTab,
    setPanelTab,
    ceoPendingRun,
    setCeoPendingRun,
    paletteOpen,
    setPaletteOpen,
    panelDrawerOpen,
    setPanelDrawerOpen,
    selectedAgentId,
    selectAgent: (id) => {
      setSelectedAgentId(id);
      setPanelTab('agent');
      setPanelOpen(true);
      if (window.matchMedia('(max-width: 1099px)').matches) setPanelDrawerOpen(true);
    },
    agentEditor,
    setAgentEditor,
    voice,
    now,
  };
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}
