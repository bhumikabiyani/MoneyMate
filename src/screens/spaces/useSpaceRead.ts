import { useCallback, useEffect, useRef } from 'react';
import { useLatestLoad } from '../../hooks/useLatestLoad';
import type { HistoryCursor } from '../../services/db';
import type { ScreenReads } from '../../services/screenData';
import type { SpaceTransaction } from '../../services/spaceCalculations';
import { spaceRefreshOptions, SpaceAccessError } from '../../services/spaces';
import { deriveLoadView } from '../../utils/latestLoad';
import { useSpaces } from './SpaceWorkspace';

export function useSpaceRead<T>(screenKey: string | null, fetch: (reads: ScreenReads, accountId: string) => Promise<T>, financialRevision = 0) {
  const { accountId, index, reads, view, invalidateAccess, isCurrentAccount } = useSpaces();
  const { state, getState, run } = useLatestLoad<T>();
  // An ordinary offline refresh keeps the last authorized revision. A denied
  // result removes the workspace index and therefore every scoped read key.
  const revision = view.kind === 'content' && index ? view.data.revision : null;
  const key = reads && screenKey !== null && revision !== null ? JSON.stringify([accountId, revision, financialRevision, screenKey]) : null;
  const load = useCallback((force = false) => {
    if (!reads || key === null || !isCurrentAccount()) return Promise.resolve();
    return run(key, () => fetch(reads, accountId), { force, ...spaceRefreshOptions });
  }, [accountId, fetch, isCurrentAccount, key, reads, run]);

  useEffect(() => {
    // The key carries the data revisions, so rows already held for it are current
    // (a tab that stopped reading while a space covered it, then came back).
    const held = getState();
    if (key !== null && held.dataKey === key && held.error === null) return;
    void load();
  }, [getState, key, load]);
  const readView = key === null ? null : deriveLoadView(state, key);
  const error = readView?.kind === 'error' ? readView.error : readView?.kind === 'content' ? readView.staleError : null;
  useEffect(() => {
    if (error instanceof SpaceAccessError) invalidateAccess();
  }, [error, invalidateAccess]);

  const data = readView?.kind === 'content' && !(error instanceof SpaceAccessError) ? readView.data : null;

  // While newer figures load, screens keep showing the previous ones instead of a
  // spinner. Display only: `view` stays 'loading', so nothing can be written or
  // shared from them. They are dropped on any error, and when the spaces this
  // account can open are no longer the ones they were read for.
  const shownFor = index ? JSON.stringify([accountId, index.data.spaces.map((space) => space.id).sort(), screenKey]) : null;
  const last = useRef<{ shownFor: string; data: T } | null>(null);
  if (data !== null && shownFor !== null) last.current = { shownFor, data };
  else if (shownFor === null || readView?.kind === 'error' || error !== null) last.current = null;
  const held = readView?.kind === 'loading' && last.current?.shownFor === shownFor ? last.current?.data ?? null : null;

  return { key, view: readView, load, data, held };
}

type HistoryPage = { rows: SpaceTransaction[]; next: HistoryCursor | null };

export function useHistoryPages(firstPage: HistoryPage | undefined, key: string | null,
  fetchNext: (cursor: HistoryCursor) => Promise<HistoryPage>) {
  const { invalidateAccess, isCurrentSnapshot } = useSpaces();
  const { state, getState, run } = useLatestLoad<{ firstPage: HistoryPage; page: HistoryPage }>();
  const view = key === null ? null : deriveLoadView(state, key);
  const data = view?.kind === 'content' && view.data.firstPage === firstPage ? view.data.page : firstPage;
  const error = view?.kind === 'error' ? view.error : view?.kind === 'content' ? view.staleError : null;

  useEffect(() => {
    if (error instanceof SpaceAccessError) invalidateAccess();
  }, [error, invalidateAccess]);

  function loadMore() {
    if (!key || !firstPage || !data?.next || !isCurrentSnapshot() || getState().pendingKey === key) return;
    const cursor = data.next;
    void run(key, async () => {
      const next = await fetchNext(cursor);
      const rows = new Map(data.rows.map((row) => [`${row.kind}:${row.row.id}`, row]));
      for (const row of next.rows) rows.set(`${row.kind}:${row.row.id}`, row);
      return { firstPage, page: { rows: [...rows.values()], next: next.next } };
    }, spaceRefreshOptions);
  }

  return { rows: data?.rows, loadMore, hasMore: !!data?.next, pending: key !== null && state.pendingKey === key, error };
}
