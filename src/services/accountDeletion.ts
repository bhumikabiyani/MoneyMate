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
 * | 401 + Auth `user_not_found`          | sign out, purge, pending cleared, `staleSession` |
 * | 401 + session rejected (revoked/expired) | sign out, purge, pending KEPT, `staleSession`  |
 * | 503 `unavailable`                     | session kept, `retry` (safe)                    |
 * | no answer / timeout / other 5xx / odd body | session kept, `retry` (`network` / `uncertain`) |
 * | 400 (`confirmation_required`, `invalid_input`) | session kept, `rejected`                |
 *
 * Success is only ever reported after the server returned `{ "deleted": true }`.
 * Sign-out is the existing flow (stops notification capture first, removes the
 * session from SecureStore, clears Credential Manager state, unbinds widgets).
 * Then everything this device kept for the account is purged; see purgeAccount.
 * Two records are kept in protected storage (an unreadable value throws and is
 * never treated as absent), both written before the request is sent (if either
 * cannot be read or saved, nothing is sent):
 * - the cleanup record: one entry per user id whose local data this device still
 *   has to purge; each is finished independently by reconcile() once the app is
 *   no longer signed in as that account;
 * - the server-pending record, keyed by user id: the server may have deleted
 *   part of the account. It survives sign-out and local cleanup, so signing in
 *   again as the same user offers "Finish deleting your account". A new account
 *   with the same Google email has a new user id and never sees it. It is only
 *   cleared once the server confirms the account is gone (200, or Auth reports
 *   `user_not_found`); a merely rejected session keeps it.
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
  | 'storage' // the recovery records could not be read or saved: nothing was sent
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
  /**
   * Where the cleanup and server-pending records are kept: protected SecureStore
   * that throws on an unreadable value instead of wiping it.
   */
  markers: Pick<SessionStorage, 'getItem' | 'setItem' | 'removeItem'>;
  timeoutMs?: number;
}

export const DELETION_MARKER_KEY = 'account.deletion.v1';
/** Server deletion started for this user id and not yet confirmed complete. */
export const pendingDeletionKey = (accountId: string) => `account.deletion.pending.v1.${accountId}`;

/** Outstanding local cleanups, one entry per deleted user id (several accounts can be pending). */
type Cleanups = Record<string, { spaceIds: string[] }>;

const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];

/** Parses the cleanup record; also reads the earlier single-account format. */
export function parseCleanups(raw: string | null): Cleanups {
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  const out: Cleanups = {};
  if (parsed && typeof parsed.accountId === 'string') {
    out[parsed.accountId] = { spaceIds: ids(parsed.spaceIds) };
    return out;
  }
  for (const [accountId, entry] of Object.entries((parsed?.accounts ?? {}) as Record<string, unknown>)) {
    out[accountId] = { spaceIds: ids((entry as { spaceIds?: unknown } | null)?.spaceIds) };
  }
  return out;
}

type StaleCheck = 'gone' | 'stale' | 'network' | 'uncertain';

export function createAccountDeletion(deps: AccountDeletionDeps) {
  const timeoutMs = deps.timeoutMs ?? 20_000;
  let inFlight: Promise<DeletionResult> | null = null;
  let notice: DeletionNotice | null = null;
  let reconciling: Promise<void> | null = null;

  // Every read-modify-write of the cleanup record is serialized.
  let recordsTail: Promise<unknown> = Promise.resolve();
  const withRecords = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = recordsTail.then(fn, fn);
    recordsTail = run.catch(() => undefined);
    return run;
  };
  /** Throws when the record exists but cannot be read: never treated as absent. */
  const readCleanups = async () => parseCleanups(await deps.markers.getItem(DELETION_MARKER_KEY));
  const writeCleanups = (all: Cleanups) => Object.keys(all).length === 0
    ? deps.markers.removeItem(DELETION_MARKER_KEY)
    : deps.markers.setItem(DELETION_MARKER_KEY, JSON.stringify({ v: 2, accounts: all }));
  /** Sets (or, with null, removes) one account's entry; other accounts are untouched. */
  const putCleanup = (accountId: string, entry: { spaceIds: string[] } | null) => withRecords(async () => {
    const all = await readCleanups();
    if (entry) all[accountId] = entry;
    else delete all[accountId];
    await writeCleanups(all);
  });

  /** Purges one account's local data; its entry is removed only once that is complete. */
  const purgeOne = async (accountId: string, spaceIds: string[]) => {
    const complete = await deps.purge(accountId, { spaceIds }).catch(() => false);
    if (complete) await putCleanup(accountId, null).catch(() => undefined);
  };

  /**
   * Signs out (if still signed in as the account), then purges. `serverGone`:
   * the server confirmed the account no longer exists, so the pending record is
   * cleared. Otherwise (e.g. only the session was rejected) it is kept so the
   * same user can sign in again and finish deleting.
   */
  const finish = async (accountId: string, spaceIds: string[], serverGone: boolean) => {
    if (serverGone) await deps.markers.removeItem(pendingDeletionKey(accountId)).catch(() => undefined);
    if (deps.currentAccount() === accountId) await deps.signOut();
    // Purging needs the account unbound (capture stopped); sign-out did that.
    if (deps.currentAccount() === accountId) return;
    await purgeOne(accountId, spaceIds);
  };

  /**
   * After a 401: does the Auth user still exist? Only Auth's `user_not_found`
   * confirms removal. A rejected session (`session_not_found`, revoked, expired)
   * says nothing about the account, and transient failures are retries.
   */
  const checkStale = async (accessToken: string): Promise<StaleCheck> => {
    try {
      const { data, error } = await deps.client.auth.getUser(accessToken);
      if (!error && data.user) return 'uncertain'; // the account still exists: retry
      const e = (error ?? {}) as { name?: string; status?: number; code?: string };
      if (e.name === 'AuthRetryableFetchError') return 'network';
      if (e.code === 'user_not_found') return 'gone';
      if (e.name === 'AuthSessionMissingError' || e.code === 'session_not_found' || e.code === 'bad_jwt' ||
          e.code === 'session_expired' || e.status === 401 || e.status === 403) return 'stale';
      return 'uncertain';
    } catch {
      return 'network';
    }
  };

  const run = async (): Promise<DeletionResult> => {
    const accountId = deps.currentAccount();
    if (!accountId) return { ok: false, reason: 'notSignedIn', retryable: false };
    const pendingKey = pendingDeletionKey(accountId);

    // The session to use: refreshed if needed. No valid session for this account
    // means the server no longer accepts it; the account itself may still exist.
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
        const known = await readCleanups().catch(() => ({} as Cleanups));
        await finish(accountId, known[accountId]?.spaceIds ?? [], false);
        return { ok: true, outcome: 'staleSession' };
      }
      accessToken = session.access_token;
    } catch {
      return { ok: false, reason: 'network', retryable: true };
    }
    if (deps.currentAccount() !== accountId) return { ok: false, reason: 'notSignedIn', retryable: false };

    // Existing records must be readable: an unreadable one is never overwritten.
    let previous: { spaceIds: string[] } | undefined;
    let hadPending: boolean;
    try {
      previous = (await readCleanups())[accountId];
      hadPending = (await deps.markers.getItem(pendingKey)) !== null;
    } catch {
      return { ok: false, reason: 'storage', retryable: true };
    }
    const snapshot = await deps.snapshot(accountId, accessToken).catch(() => ({ spaceIds: [] as string[] }));
    const spaceIds = [...new Set([...(previous?.spaceIds ?? []), ...snapshot.spaceIds])];

    /** Puts this account's records back as they were: used only when nothing was sent. */
    const restore = async () => {
      await putCleanup(accountId, previous ?? null).catch(() => undefined);
      if (!hadPending) await deps.markers.removeItem(pendingKey).catch(() => undefined);
    };

    // Both recovery records must be durable before the server can delete anything.
    try {
      await putCleanup(accountId, { spaceIds });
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

    if (answer === 'deleted') {
      notice = 'deleted';
      await finish(accountId, spaceIds, true);
      return { ok: true, outcome: 'deleted' };
    }
    if (answer === 'stale') {
      // A 401 can mean the account is gone, the session was revoked, or the
      // gateway refused a token it considers expired (e.g. clock skew).
      const check = await checkStale(accessToken);
      if (check === 'gone' || check === 'stale') {
        notice = 'staleSession';
        await finish(accountId, spaceIds, check === 'gone');
        return { ok: true, outcome: 'staleSession' };
      }
      return { ok: false, reason: check, retryable: true };
    }
    if (answer === 'rejected') {
      // This request changed nothing; an earlier attempt's records still apply.
      await restore();
      return { ok: false, reason: 'rejected', retryable: false };
    }
    // 503 / no answer / odd answer: the session is kept; retrying is safe. The
    // records stay so cleanup and retry still happen if the session ends.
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
     * Whether this device sent a deletion of `accountId` that the server has not
     * confirmed complete: true / false, or null when the record could not be read
     * (the caller offers a retry; the record itself is left intact). Survives
     * sign-out and local cleanup; keyed by user id.
     */
    async isPending(accountId: string): Promise<boolean | null> {
      try {
        return (await deps.markers.getItem(pendingDeletionKey(accountId))) !== null;
      } catch {
        return null;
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
     * Finishes interrupted deletions: every account with an outstanding cleanup
     * that the app is no longer signed in as (signed out, expired, revoked, or
     * another account) has its local data purged, each independently. Call on
     * auth state changes. Server-pending records are not touched: the same user
     * can still sign in and finish deleting. An unreadable record is left for
     * a later attempt.
     */
    reconcile(): Promise<void> {
      if (reconciling) return reconciling;
      const job = (async () => {
        if (inFlight) return;
        const current = deps.currentAccount();
        // Never while restoring: the session may still turn out to be one of these accounts.
        if (current === undefined) return;
        const all = await withRecords(readCleanups).catch(() => null);
        if (!all) return;
        for (const [accountId, entry] of Object.entries(all)) {
          if (accountId === current || deps.currentAccount() !== current) continue;
          await purgeOne(accountId, entry.spaceIds);
        }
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
