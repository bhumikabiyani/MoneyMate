/**
 * Account deletion (issue #15; API contract §7 `account-delete`).
 *
 * The app calls the authenticated `account-delete` Edge Function with exactly
 * `{ "confirm": "DELETE" }`: never a user id, never the internal RPC. The server
 * de-identifies the profile (shared history stays as "Deleted user"), transfers
 * or archives owned shared spaces, deletes personal data and then the Auth user.
 * Every step is idempotent, so any uncertain outcome is resolved by retrying.
 *
 * | Server answer                         | Result here                                     |
 * |---------------------------------------|-------------------------------------------------|
 * | 200 `{ "deleted": true }`             | sign out, purge this device's data, `deleted`   |
 * | 401 (session no longer valid / Auth user gone) | sign out, purge, `staleSession` (not claimed as deleted) |
 * | 503 `unavailable`                     | session kept, `retry` (safe)                    |
 * | no answer / timeout / other 5xx / odd body | session kept, `retry` (`network` / `uncertain`) |
 * | 400 (`confirmation_required`, `invalid_input`) | session kept, `rejected`                |
 *
 * Success is only ever reported after the server returned `{ "deleted": true }`.
 * Sign-out is the existing flow (stops notification capture first, removes the
 * session from SecureStore, clears Credential Manager state, unbinds widgets).
 * Then everything this device kept for the account is purged; see purgeAccount.
 * Two records are kept, both written before the request is sent (if either
 * cannot be saved, nothing is sent):
 * - the cleanup marker: this device still has local data to purge for the
 *   account; finished by reconcile() once the app is no longer signed in as it;
 * - the server-pending record, keyed by user id: the server may have deleted
 *   part of the account. It survives sign-out and local cleanup, so signing in
 *   again as the same user offers "Finish deleting your account". A new account
 *   with the same Google email has a new user id and never sees it. It is only
 *   cleared once the server confirms the account is gone.
 * Capture must be confirmed stopped before the request is sent.
 *
 * Nothing here logs; the access token is only placed in the request header.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SessionStorage } from './secureSessionStorage';

export type DeletionFailure =
  | 'unavailable' // 503: the server could not finish; safe to retry
  | 'network' // no answer (offline, timeout): may or may not have happened; safe to retry
  | 'uncertain' // an unexpected answer; safe to retry
  | 'rejected' // 400: the request was refused (nothing changed)
  | 'storage' // the recovery records could not be saved: nothing was sent
  | 'capture' // notification capture could not be confirmed stopped: nothing was sent
  | 'notSignedIn';

export type DeletionResult =
  | { ok: true; outcome: 'deleted' }
  | { ok: true; outcome: 'staleSession' }
  | { ok: false; reason: DeletionFailure; retryable: boolean };

export type DeletionNotice = 'deleted' | 'staleSession';

export type ServerAnswer = 'deleted' | 'stale' | 'unavailable' | 'network' | 'uncertain' | 'rejected';

/** Pure: maps a functions.invoke outcome to what happened on the server. */
export async function classifyDeletionResponse(data: unknown, error: unknown): Promise<ServerAnswer> {
  if (!error) {
    return data !== null && typeof data === 'object' && (data as { deleted?: unknown }).deleted === true
      ? 'deleted'
      : 'uncertain';
  }
  const name = (error as { name?: unknown } | null)?.name;
  if (name !== 'FunctionsHttpError') return 'network'; // fetch failed, relay error, abort/timeout
  const context = (error as { context?: unknown }).context as { status?: unknown } | undefined;
  const status = typeof context?.status === 'number' ? context.status : undefined;
  if (status === 401) return 'stale';
  if (status === 503) return 'unavailable';
  if (status === 400) return 'rejected';
  return 'uncertain';
}

export type AccountSnapshot = { spaceIds: string[] };

export interface AccountDeletionDeps {
  client: Pick<SupabaseClient, 'auth' | 'functions'>;
  /** The signed-in account; null when signed out; undefined while the session is still being restored. */
  currentAccount(): string | null | undefined;
  /** The existing sign-out (capture stopped first, session cleared, Google state cleared). */
  signOut(): Promise<unknown>;
  /** Server ids needed to find this account's local records (taken before deleting). */
  snapshot(accountId: string, accessToken: string): Promise<AccountSnapshot>;
  /** Deletes everything this device keeps for the account. Resolves true when complete. */
  purge(accountId: string, snapshot: AccountSnapshot): Promise<boolean>;
  /**
   * Stops notification capture for the account before a deletion request is
   * sent (it is not resumed: a partially deleted account cannot use the Inbox).
   * Resolves true only when capture is confirmed stopped (or cannot run on this
   * device); otherwise the request is not sent.
   */
  pauseCapture?(accountId: string): Promise<boolean>;
  /** Where the in-progress marker is kept (SecureStore). */
  markers: Pick<SessionStorage, 'getItem' | 'setItem' | 'removeItem'>;
  timeoutMs?: number;
}

export const DELETION_MARKER_KEY = 'account.deletion.v1';
/** Server deletion started for this user id and not yet confirmed complete. */
export const pendingDeletionKey = (accountId: string) => `account.deletion.pending.v1.${accountId}`;

export function createAccountDeletion(deps: AccountDeletionDeps) {
  const timeoutMs = deps.timeoutMs ?? 20_000;
  let inFlight: Promise<DeletionResult> | null = null;
  let notice: DeletionNotice | null = null;
  let reconciling: Promise<void> | null = null;

  const readMarker = async (): Promise<{ accountId: string; spaceIds: string[] } | null> => {
    try {
      const raw = await deps.markers.getItem(DELETION_MARKER_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed.accountId === 'string' && Array.isArray(parsed.spaceIds)) {
        return { accountId: parsed.accountId, spaceIds: parsed.spaceIds.filter((id: unknown): id is string => typeof id === 'string') };
      }
    } catch {
      // unreadable: treated as absent
    }
    return null;
  };

  /** Signs out (if still signed in as the account), then purges; clears the marker once complete. */
  const finish = async (accountId: string, snapshot: AccountSnapshot, serverGone: boolean) => {
    // The server confirmed the account is gone: nothing left to finish there.
    if (serverGone) await deps.markers.removeItem(pendingDeletionKey(accountId)).catch(() => undefined);
    if (deps.currentAccount() === accountId) await deps.signOut();
    // Purging needs the account unbound (capture stopped); sign-out did that.
    if (deps.currentAccount() === accountId) return;
    const complete = await deps.purge(accountId, snapshot).catch(() => false);
    if (complete) await deps.markers.removeItem(DELETION_MARKER_KEY).catch(() => undefined);
  };

  const confirmStale = async (accessToken: string): Promise<ServerAnswer> => {
    try {
      const { data, error } = await deps.client.auth.getUser(accessToken);
      if (!error && data.user) return 'uncertain'; // the account still exists: retry
      if (error && (error as { name?: string }).name === 'AuthRetryableFetchError') return 'network';
      // Only a definite rejection of this user/session is stale. A 5xx, 429 or
      // anything unexplained is a transient failure, never a confirmed deletion.
      const e = (error ?? {}) as { name?: string; status?: number; code?: string };
      if (e.name === 'AuthSessionMissingError') return 'stale'; // session_not_found
      if (e.code === 'user_not_found' || e.code === 'bad_jwt' || e.code === 'session_expired') return 'stale';
      return e.status === 401 || e.status === 403 || e.status === 404 ? 'stale' : 'uncertain';
    } catch {
      return 'network';
    }
  };

  const run = async (): Promise<DeletionResult> => {
    const accountId = deps.currentAccount();
    if (!accountId) return { ok: false, reason: 'notSignedIn', retryable: false };

    // The session to use: refreshed if needed. No valid session for this account
    // means the server can no longer accept it (e.g. the account is already gone).
    let accessToken: string;
    try {
      // supabase-js retries a failed refresh for ~30 s; don't make the user wait that long.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), timeoutMs); });
      const outcome = await Promise.race([deps.client.auth.getSession(), timedOut]);
      clearTimeout(timer);
      if (outcome === 'timeout') return { ok: false, reason: 'network', retryable: true };
      const { data, error } = outcome;
      const session = data.session;
      if (!session || session.user.id !== accountId) {
        if (error && (error as { name?: string }).name === 'AuthRetryableFetchError') {
          return { ok: false, reason: 'network', retryable: true };
        }
        notice = 'staleSession';
        // Not confirmed by the server: the pending record (if any) is kept.
        await finish(accountId, { spaceIds: (await readMarker())?.spaceIds ?? [] }, false);
        return { ok: true, outcome: 'staleSession' };
      }
      accessToken = session.access_token;
    } catch {
      return { ok: false, reason: 'network', retryable: true };
    }
    if (deps.currentAccount() !== accountId) return { ok: false, reason: 'notSignedIn', retryable: false };

    // What this device will need to purge, recorded before anything is deleted.
    const previousRaw = await deps.markers.getItem(DELETION_MARKER_KEY).catch(() => null);
    const previous = await readMarker();
    const pendingKey = pendingDeletionKey(accountId);
    const hadPending = (await deps.markers.getItem(pendingKey).catch(() => null)) !== null;
    const snapshot = await deps.snapshot(accountId, accessToken).catch(() => ({ spaceIds: [] as string[] }));
    const spaceIds = [...new Set([...(previous?.accountId === accountId ? previous.spaceIds : []), ...snapshot.spaceIds])];

    /** Puts both records back as they were: used only when nothing was sent. */
    const restore = async () => {
      await (previousRaw === null
        ? deps.markers.removeItem(DELETION_MARKER_KEY)
        : deps.markers.setItem(DELETION_MARKER_KEY, previousRaw)).catch(() => undefined);
      if (!hadPending) await deps.markers.removeItem(pendingKey).catch(() => undefined);
    };

    // Both recovery records must be durable before the server can delete anything.
    try {
      await deps.markers.setItem(DELETION_MARKER_KEY, JSON.stringify({ accountId, spaceIds }));
      await deps.markers.setItem(pendingKey, JSON.stringify({ accountId }));
    } catch {
      await restore();
      return { ok: false, reason: 'storage', retryable: true };
    }

    // From here the deletion may happen at any moment: capture must be stopped first.
    const stopped = deps.pauseCapture
      ? await deps.pauseCapture(accountId).then((value) => value === true, () => false)
      : true;
    if (!stopped) {
      await restore();
      return { ok: false, reason: 'capture', retryable: true };
    }
    if (deps.currentAccount() !== accountId) {
      await restore();
      return { ok: false, reason: 'notSignedIn', retryable: false };
    }

    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    let answer: ServerAnswer;
    try {
      const { data, error } = await deps.client.functions.invoke('account-delete', {
        body: { confirm: 'DELETE' },
        // Pinned to the account checked above, even if auth state changes meanwhile.
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: abort.signal,
      });
      answer = await classifyDeletionResponse(data, error);
    } catch {
      answer = 'network';
    } finally {
      clearTimeout(timer);
    }

    // A 401 can also mean the gateway refused a token it considers expired (e.g.
    // clock skew). Only a server that no longer knows this session/user is stale.
    if (answer === 'stale') answer = await confirmStale(accessToken);

    if (answer === 'deleted' || answer === 'stale') {
      notice = answer === 'deleted' ? 'deleted' : 'staleSession';
      await finish(accountId, { spaceIds }, true);
      return { ok: true, outcome: answer === 'deleted' ? 'deleted' : 'staleSession' };
    }
    if (answer === 'rejected') {
      // This request changed nothing; an earlier attempt's records still apply.
      await restore();
      return { ok: false, reason: 'rejected', retryable: false };
    }
    // 503 / no answer / odd answer: the session is kept; retrying is safe. The
    // marker stays so cleanup still happens if the account turns out to be gone.
    return { ok: false, reason: answer, retryable: true };
  };

  return {
    /** Deletes the signed-in account. Concurrent calls share one request. */
    deleteAccount(): Promise<DeletionResult> {
      if (inFlight) return inFlight;
      const attempt = run();
      inFlight = attempt;
      attempt.finally(() => {
        if (inFlight === attempt) inFlight = null;
      });
      return attempt;
    },

    /**
     * True if this device sent a deletion of `accountId` that the server has not
     * confirmed complete. Survives sign-out and local cleanup; keyed by user id.
     */
    async isPending(accountId: string): Promise<boolean> {
      try {
        return (await deps.markers.getItem(pendingDeletionKey(accountId))) !== null;
      } catch {
        return false;
      }
    },

    get inProgress(): boolean {
      return inFlight !== null;
    },

    /** One-shot notice for the sign-in screen after a deletion ended the session. */
    takeNotice(): DeletionNotice | null {
      const value = notice;
      notice = null;
      return value;
    },

    /**
     * Finishes an interrupted deletion: once the app is no longer signed in as the
     * account in the marker (signed out, expired, revoked, or another account),
     * that account's local data is purged. Call on auth state changes. The
     * server-pending record is not touched: the same user can still sign in and
     * finish deleting.
     */
    reconcile(): Promise<void> {
      if (reconciling) return reconciling;
      const job = (async () => {
        if (inFlight) return;
        const marker = await readMarker();
        const current = deps.currentAccount();
        // Never while restoring: the session may still turn out to be this account.
        if (!marker || current === undefined || current === marker.accountId) return;
        const complete = await deps.purge(marker.accountId, { spaceIds: marker.spaceIds }).catch(() => false);
        if (complete) await deps.markers.removeItem(DELETION_MARKER_KEY).catch(() => undefined);
      })();
      reconciling = job;
      job.finally(() => {
        if (reconciling === job) reconciling = null;
      });
      return job;
    },
  };
}

export type AccountDeletion = ReturnType<typeof createAccountDeletion>;
