import React, { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useLatestLoad } from '../../hooks/useLatestLoad';
import { deriveLoadView, type RunOptions } from '../../utils/latestLoad';
import { activeSpaceSelection, loadSpaceSnapshot, SpaceAccessError, spaceRefreshOptions, visibleSpaceSnapshot, type SpaceAdapter, type SpaceRead } from '../../services/spaces';
import { indexSpaceData } from '../../services/spaceCalculations';
import type { MemberManagementAdapter } from '../../services/invitations';

function useWorkspace(accountId: string, adapter: SpaceAdapter, isCurrentAccount: () => boolean) {
  const { state, run } = useLatestLoad<SpaceRead>();
  const [selection, setSelection] = useState<string | null>(null);
  const [mutationPending, setMutationPending] = useState(false);
  const [minimumRevision, setMinimumRevision] = useState(0);
  const mutating = useRef(false);
  const active = useRef(false);
  const snapshotVersion = useRef(0);
  const version = snapshotVersion.current;

  const refresh = React.useCallback((options?: RunOptions) => run(accountId, async () => {
    const revision = ++snapshotVersion.current;
    const snapshot = await loadSpaceSnapshot(accountId, adapter, isCurrentAccount);
    return { revision, snapshot };
  }, { ...options, ...spaceRefreshOptions }), [accountId, adapter, isCurrentAccount, run]);

  const refreshAccess = React.useCallback(() => {
    if (!active.current || !isCurrentAccount()) return Promise.resolve();
    setMinimumRevision(snapshotVersion.current + 1);
    return refresh({ force: true });
  }, [isCurrentAccount, refresh]);

  useEffect(() => {
    active.current = true;
    void refresh();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refresh({ force: true });
    });
    return () => {
      active.current = false;
      subscription.remove();
    };
  }, [refresh]);

  const view = deriveLoadView(state, accountId);
  // Never reuse last-known rows on an authoritative access failure.
  const data = isCurrentAccount() ? visibleSpaceSnapshot(view, minimumRevision) : null;
  const index = useMemo(() => data ? indexSpaceData(data) : null, [data]);
  const current = selection !== null && data ? activeSpaceSelection(data.spaces, selection) : undefined;
  const scope = selection === null ? null : current?.id ?? selection;
  const snapshotRef = useRef({ data, scope });
  snapshotRef.current = { data, scope };

  useEffect(() => {
    if (data && selection !== null && current?.id !== selection) {
      setSelection(current?.id ?? null);
    }
  }, [current, data, selection]);

  function isCurrentSnapshot() {
    return active.current && isCurrentAccount() && snapshotVersion.current === version &&
      snapshotRef.current.data === data && snapshotRef.current.scope === scope;
  }

  async function mutate(action: () => Promise<void>, options?: { membershipChanged: boolean }) {
    if (!data || view.kind !== 'content' || view.staleError || state.pending || mutating.current ||
        !active.current || !isCurrentAccount()) return;
    if (!isCurrentSnapshot()) throw new Error('Space data changed. Try again.');
    mutating.current = true;
    snapshotVersion.current += 1;
    setMutationPending(true);
    try {
      await action();
      if (options?.membershipChanged) await refreshAccess();
      else await refresh({ force: true });
    } catch (error) {
      if (error instanceof SpaceAccessError) await refreshAccess();
      throw error;
    } finally {
      mutating.current = false;
      if (active.current && isCurrentAccount()) setMutationPending(false);
    }
  }

  return {
    accountId, adapter, index, view, scope, refreshing: state.refreshing, pending: state.pending, refresh, refreshAccess, mutate,
    canWrite: !!data && view.kind === 'content' && !view.staleError && !state.pending && !mutationPending,
    canExport: !!data && view.kind === 'content' && !view.staleError && !state.pending && !mutationPending,
    select(id: string | null) {
      if (!data || snapshotRef.current.data !== data || !isCurrentAccount() || (id !== null && !index?.spaces.has(id))) return;
      if (snapshotRef.current.scope !== id) snapshotVersion.current += 1;
      snapshotRef.current = { data, scope: id };
      setSelection(id);
    },
    isCurrentAccount, isCurrentSnapshot,
  };
}

const SpaceContext = createContext<(ReturnType<typeof useWorkspace> & { memberAdapter?: MemberManagementAdapter }) | null>(null);

export function SpaceWorkspaceProvider({ accountId, adapter, memberAdapter, isCurrentAccount, children }: {
  accountId: string; adapter: SpaceAdapter; memberAdapter?: MemberManagementAdapter; isCurrentAccount(): boolean; children: ReactNode;
}) {
  const workspace = useWorkspace(accountId, adapter, isCurrentAccount);
  return <SpaceContext.Provider value={{ ...workspace, memberAdapter }}>{children}</SpaceContext.Provider>;
}

export function useSpaces() {
  const workspace = useContext(SpaceContext);
  if (!workspace) throw new Error('Spaces require an account workspace.');
  return workspace;
}
