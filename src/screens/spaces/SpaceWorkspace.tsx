import React, { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useLatestLoad } from '../../hooks/useLatestLoad';
import { deriveLoadView, type RunOptions } from '../../utils/latestLoad';
import { activeSpaceSelection, loadSpaceSnapshot, SpaceAccessError, spaceRefreshOptions, visibleSpaceSnapshot, type SpaceAdapter, type SpaceRead } from '../../services/spaces';
import { indexSpaceData } from '../../services/spaceCalculations';
import type { MemberManagementAdapter } from '../../services/invitations';
import type { FinancialMutations } from '../../services/financialMutations';
import { FinancialMutationError } from '../../services/financialMutations';
import { widgetAccess } from '../../services/widgetAccess';
import { accessReaction, accessSignature, watchesAccess, watchSpaceAccess } from '../../services/accessWatch';
import type { ScreenReads } from '../../services/screenData';

type FinancialArea = 'expense' | 'settlement' | 'saving' | 'budget' | 'category';
type FinancialView = 'dashboard' | 'details' | 'history' | 'analytics' | 'budgets' | 'savings';

function affectedViews(area: FinancialArea, space: string | null): string[] {
  switch (area) {
    case 'budget': return ['budgets'];
    case 'saving': return ['savings', 'dashboard', 'history:all'];
    case 'settlement': return ['dashboard', `details:${space}`, 'history:all', `history:${space}`];
    case 'expense': return [...affectedViews('settlement', space), 'budgets', 'analytics:all', `analytics:${space}`];
    case 'category': return [...affectedViews('expense', space), 'savings'];
  }
}

function useWorkspace(accountId: string, adapter: SpaceAdapter, isCurrentAccount: () => boolean, reads?: ScreenReads, writer?: FinancialMutations) {
  const { state, run } = useLatestLoad<SpaceRead>();
  const [selection, setSelection] = useState<string | null>(null);
  const [mutationPending, setMutationPending] = useState(false);
  const [minimumRevision, setMinimumRevision] = useState(0);
  const mutating = useRef(false);
  const financialLock = useRef(false);
  const [writing, setWriting] = useState(false);
  const [financialRevisions, setFinancialRevisions] = useState<Record<string, number>>({});
  const active = useRef(false);
  const snapshotVersion = useRef(0);
  const lastWidgetSpaces = useRef<string[]>([]);
  const version = snapshotVersion.current;

  const refresh = React.useCallback((options?: RunOptions) => run(accountId, async () => {
    const revision = ++snapshotVersion.current;
    const snapshot = await loadSpaceSnapshot(accountId, reads ? { load: reads.workspace } : adapter, isCurrentAccount);
    return { revision, snapshot };
  }, { ...options, ...spaceRefreshOptions }), [accountId, adapter, isCurrentAccount, reads, run]);

  const invalidateAccess = React.useCallback(() => {
    if (active.current && isCurrentAccount()) {
      // Fence pending shares and writes before React publishes the new view.
      const revision = ++snapshotVersion.current;
      setMinimumRevision(revision);
      widgetAccess.invalidate();
    }
  }, [isCurrentAccount]);

  const refreshAccess = React.useCallback(() => {
    if (!active.current || !isCurrentAccount()) return Promise.resolve();
    invalidateAccess();
    return refresh({ force: true });
  }, [invalidateAccess, isCurrentAccount, refresh]);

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
  const workspaceError = view.kind === 'error' ? view.error : view.kind === 'content' ? view.staleError : null;
  // Index requests saved by earlier app versions while their spaces are still listed (#15).
  const listedSpaces = index ? index.data.spaces.map((space) => space.id).join(',') : '';
  useEffect(() => {
    if (!writer || !listedSpaces || !isCurrentAccount()) return;
    void writer.indexExisting(accountId, listedSpaces.split(',')).catch(() => undefined);
  }, [accountId, isCurrentAccount, listedSpaces, writer]);
  useEffect(() => {
    if (!reads || !isCurrentAccount() || state.pending) return;
    if (workspaceError || !index) {
      widgetAccess.invalidate();
      return;
    }
    const accessible = new Set(index.data.spaces.filter((space) => !space.is_archived).map((space) => space.id));
    if (lastWidgetSpaces.current.some((id) => !accessible.has(id))) widgetAccess.invalidate();
    lastWidgetSpaces.current = [...accessible];
    widgetAccess.refresh();
  }, [index, isCurrentAccount, reads, state.pending, workspaceError]);
  // A member removed by someone else gets no event, so an open workspace with shared
  // spaces checks its access now and then. Losing the open space (or all access) drops
  // the workspace at once. Any other change, such as another space lost, added or
  // archived, reloads in place, so the open screen and any half-written form stay.
  const hasShared = index?.data.spaces.some((space) => space.type === 'shared') ?? false;
  const accessReady = !!reads && watchesAccess({ hasList: !!index && view.kind === 'content', reloading: state.pending, hasShared });
  const listedAccess = index ? accessSignature(index.data.spaces) : '';
  useEffect(() => {
    if (!reads || !accessReady || !hasShared || !isCurrentAccount()) return;
    return watchSpaceAccess({
      listed: listedAccess,
      probe: () => reads.spaceAccess(accountId),
      isActive: () => active.current && AppState.currentState === 'active' && isCurrentAccount(),
      onChange: (change) => {
        if (!active.current || !isCurrentAccount()) return;
        if (accessReaction(change, snapshotRef.current.scope) === 'drop') {
          void refreshAccess();
          return;
        }
        if (change.lost.length) widgetAccess.invalidate();
        void refresh({ force: true });
      },
    });
  }, [accessReady, accountId, hasShared, isCurrentAccount, listedAccess, reads, refresh, refreshAccess]);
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
        !active.current || !isCurrentAccount()) throw new Error('Space data changed. Try again.');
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
      else if (active.current && isCurrentAccount()) await refresh({ force: true });
      throw error;
    } finally {
      mutating.current = false;
      if (active.current && isCurrentAccount()) setMutationPending(false);
    }
  }

  const canWriteFinancial = !!writer && !mutationPending && !!data && view.kind === 'content' && !view.staleError && !state.pending && !writing;

  async function writeFinancial<T>(area: FinancialArea, spaceId: string | null,
    action: (transport: FinancialMutations) => Promise<T>, options?: { fromInbox: true }) {
    if (!writer || !canWriteFinancial || !isCurrentSnapshot() || financialLock.current ||
        (spaceId !== null && ((!options?.fromInbox && scope !== spaceId) || index?.spaces.get(spaceId)?.is_archived !== false))) {
      throw new Error('Space data changed. Try again.');
    }
    financialLock.current = true;
    setWriting(true);
    const update = () => {
      if (!active.current || !isCurrentAccount()) return;
      const affected = affectedViews(area, spaceId);
      setFinancialRevisions((previous) => {
        const updated = { ...previous };
        for (const name of affected) updated[name] = (updated[name] ?? 0) + 1;
        return updated;
      });
    };
    try {
      const result = await action(writer);
      update();
      if (area === 'expense' || area === 'settlement') widgetAccess.refresh();
      if (area === 'category' && active.current && isCurrentAccount()) await refresh({ force: true });
      return result;
    } catch (error) {
      if (error instanceof SpaceAccessError ||
          (error instanceof FinancialMutationError && ['MM001', 'MM002', 'MM003', 'MM004', 'MM005', '42501'].includes(error.code))) {
        await refreshAccess();
      } else if (error instanceof FinancialMutationError &&
          ['MM015', 'MM016', 'MM017', 'MM018', 'not_confirmed', 'edit_conflict', 'edit_removed', 'uncertain'].includes(error.code)) {
        update();
        if (area === 'category' && active.current && isCurrentAccount()) await refresh({ force: true });
      }
      throw error;
    } finally {
      financialLock.current = false;
      if (active.current && isCurrentAccount()) setWriting(false);
    }
  }

  return {
    writer, canWriteFinancial, writeFinancial, writing,
    financialRevision(view: FinancialView, scope?: string | null) {
      return financialRevisions[scope === undefined ? view : `${view}:${scope ?? 'all'}`] ?? 0;
    },
    accountId, adapter, index, view, scope, reads, refreshing: state.refreshing, pending: state.pending, refresh, refreshAccess, invalidateAccess, mutate,
    canWrite: !writing && !!data && view.kind === 'content' && !view.staleError && !state.pending && !mutationPending,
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

export function SpaceWorkspaceProvider({ accountId, adapter, memberAdapter, isCurrentAccount, reads, writer, children }: {
  accountId: string; adapter: SpaceAdapter; memberAdapter?: MemberManagementAdapter; isCurrentAccount(): boolean;
  reads?: ScreenReads; writer?: FinancialMutations; children: ReactNode;
}) {
  const workspace = useWorkspace(accountId, adapter, isCurrentAccount, reads, writer);
  return <SpaceContext.Provider value={{ ...workspace, memberAdapter }}>{children}</SpaceContext.Provider>;
}

export function useSpaces() {
  const workspace = useContext(SpaceContext);
  if (!workspace) throw new Error('Spaces require an account workspace.');
  return workspace;
}
