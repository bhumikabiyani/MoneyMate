/**
 * Authentication service: Supabase Auth with native Google Sign-In only
 * (API contract §1; no passwords, no email codes).
 *
 * - signInWithGoogle()     -> Google's account chooser (Credential Manager, fresh
 *                             nonce), then supabase.auth.signInWithIdToken({
 *                             provider: 'google', token, nonce }) (nonce check on);
 *                             creates the account on first use; refused while signed
 *                             in; concurrent calls share one attempt. The session is
 *                             persisted by supabase-js into SecureStore.
 * - getSession()           -> current AuthState (restores and refreshes as needed)
 * - validateSession()      -> asks the server whether the session is still valid
 *                             (detects revoked sessions and deleted users)
 * - signOut()              -> revokes this device's session when online and always
 *                             clears it locally
 *
 * Failure policy:
 * - Transient failures (no network, timeouts, 502/503/504) never sign the user out.
 *   With a stored session the state is `signedIn` with `offline: true`; supabase-js
 *   keeps retrying the refresh while the app is in the foreground.
 * - A session the server definitively rejects (refresh token revoked or reused,
 *   session or user deleted, invalid JWT) is cleared from the device and the state
 *   becomes `signedOut` with reason `expired` or `revoked`.
 *
 * Whenever a user's session ends (sign-out, expiry, revocation, account switch),
 * the `onSessionEnded` hooks run for that user and per-account device state is
 * unbound (`bindAccount(null)`) BEFORE any listener is told about the next state,
 * so per-user state (Expense Inbox, notification capture, caches) can never leak
 * into the next account. Sign-out unbinds first, before any network request, and
 * persists a marker so an interrupted sign-out is finished on the next start.
 * Whenever a session ends, the device's Google sign-in state is cleared too, so
 * the next sign-in shows the account picker (switching accounts).
 *
 * Nothing in this module logs. AuthState never contains tokens; the Google ID
 * token and raw nonce live only in local variables for the one signInWithIdToken call.
 */
import {
  isAuthApiError,
  isAuthError,
  isAuthRetryableFetchError,
  isAuthSessionMissingError,
  isAuthRefreshDiscardedError,
} from '@supabase/supabase-js';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { pinnedSupabase, supabase } from './supabase';
import { AUTH_STORAGE_KEY, secureSessionStorage } from './secureSessionStorage';
import type { SessionStorage } from './secureSessionStorage';
import { createPushDevice } from './pushDevice';
import { InboxService } from './inbox';
import { widgetAccess } from './widgetAccess';
import { googleAuth } from './googleAuth';
import type { GoogleErrorKind, GoogleTokenResult } from './googleAuth';

// ------------------------------------------------------------------ types

export type SignedOutReason =
  | 'none' // never signed in on this device (or nothing stored)
  | 'signedOut' // the user signed out
  | 'captureCleanupPending' // native capture has yet to acknowledge clearing the grant
  | 'expired' // the session could not be renewed (refresh token rejected)
  | 'revoked'; // the server says the session or user no longer exists

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut'; reason: SignedOutReason }
  | { status: 'signedIn'; userId: string; email: string | null; offline: boolean };

export type AuthErrorKind =
  | 'cancelled' // the user closed the Google account picker: not an error to show
  | 'unsupportedDevice' // no Google Play services / credential provider on this device
  | 'noGoogleAccount' // no usable Google account on the device
  | 'googleFailed' // Google sign-in failed on the device (often configuration or network)
  | 'configuration' // this build's Google / Supabase sign-in setup does not match
  | 'invalidToken' // Supabase rejected the Google ID token (expired, wrong audience)
  | 'rateLimited'
  | 'network' // transient: retry
  | 'unavailable' // server error (5xx that isn't a gateway error)
  | 'signupDisabled'
  | 'sessionInvalid'
  | 'alreadySignedIn' // sign out first: switching accounts is explicit
  | 'storageError' // the session could not be cleared from secure storage
  | 'captureCleanupPending' // notification capture could not be confirmed off
  | 'notConfigured'
  | 'unknown';

export type AuthResult<T = undefined> =
  | { ok: true; value: T }
  | { ok: false; error: AuthErrorKind; retryAfterSeconds?: number };

/** Inputs to the session state machine. Carries identities only, never tokens. */
export type AuthEvent =
  | { type: 'session'; userId: string; email: string | null; confirmed?: true } // only server-confirmed sessions renew capture
  | { type: 'offline'; userId: string; email: string | null } // stored session; renewal failed transiently
  | { type: 'noSession' } // nothing stored
  | { type: 'ended'; reason: Exclude<SignedOutReason, 'none'> };

type SessionEndedHook = (userId: string) => void | Promise<void>;

export interface AuthServiceOptions {
  /** The same storage and key given to createClient (used to read the stored identity while offline and to force-clear). */
  storage: SessionStorage;
  storageKey: string;
  /** Runs only on explicit or interrupted sign-out, after capture stops and before the JWT is cleared. */
  removeDevicePushToken?: (accountId: string, accessToken: string, signal: AbortSignal) => Promise<void>;
  pushCleanupTimeoutMs?: number;
  /** Run (in order, awaited, errors swallowed) for a user whose session ended. */
  onSessionEnded?: SessionEndedHook[];
  /**
   * Binds per-account device state (Expense Inbox, native notification capture)
   * to the signed-in account, or unbinds it with null. Called inside the
   * transition queue whenever the bound account changes, before listeners hear
   * about the new state; never while the session is still being restored.
   * Sign-out calls it with null first, before any network request.
   */
  bindAccount?: (userId: string | null) => boolean | void | Promise<boolean | void>;
  /**
   * Called (inside the transition queue, after binding) each time the server has
   * just confirmed the account's session by sign-in, token refresh or validation.
   * Cached session restores do not confirm the account. Used to renew the native capture lease.
   */
  onSessionConfirmed?: (userId: string) => void | Promise<void>;
  /**
   * How long getSession() waits for a token refresh before answering from the
   * stored session (`offline: true`). supabase-js retries a refresh that fails on
   * the network for up to ~30 s; the app must not wait that long to start.
   * The refresh continues in the background and its outcome arrives as an event.
   */
  sessionTimeoutMs?: number;
  /** Google Sign-In (token source and device sign-out). Without it, sign-in reports `notConfigured`. */
  google?: GoogleIdentity;
}

/** What the auth service needs from Google Sign-In (see googleAuth.ts). */
export interface GoogleIdentity {
  readonly isConfigured: boolean;
  requestIdToken(): Promise<GoogleTokenResult>;
  /** Clears the device's Google sign-in state. Never throws. */
  signOut(): Promise<void>;
}

export const DEFAULT_SESSION_TIMEOUT_MS = 6000;

type AuthClient = Pick<SupabaseClient, 'auth'>;

// ------------------------------------------------------------------ pure helpers

const RATE_LIMIT_CODES = new Set(['over_request_rate_limit', 'over_email_send_rate_limit']);
const SIGNUP_DISABLED_CODES = new Set(['signup_disabled']);
const CONFIGURATION_CODES = new Set(['provider_disabled', 'oauth_provider_not_supported']);
const SESSION_INVALID_CODES = new Set([
  'session_not_found',
  'session_expired',
  'refresh_token_not_found',
  'refresh_token_already_used',
  'user_not_found',
  'user_banned',
  'bad_jwt',
  'no_authorization',
]);

/** True for failures that say nothing about the session's validity (retry later). */
export function isTransientAuthError(error: unknown): boolean {
  if (!error) return false;
  if (isAuthError(error)) return isAuthRetryableFetchError(error);
  return true; // non-auth exceptions (e.g. fetch threw outside auth-js): don't sign out on them
}

/** True if the server definitively rejected the session. */
export function isSessionRejected(error: unknown): boolean {
  if (!isAuthApiError(error)) return false;
  if (error.code && SESSION_INVALID_CODES.has(error.code)) return true;
  return error.status === 401 || error.status === 403 || error.status === 404;
}

/** Maps a Supabase Auth error to a small, UI-friendly set. Never exposes the raw message. */
export function classifyAuthError(error: unknown): { kind: AuthErrorKind; retryAfterSeconds?: number } {
  if (!error) return { kind: 'unknown' };
  if (!isAuthError(error)) return { kind: 'unknown' };
  if (isAuthRetryableFetchError(error)) {
    // supabase-js retries 5xx too; only status 0 means the network itself failed.
    // (Still transient for the session: isTransientAuthError is unchanged.)
    return typeof error.status === 'number' && error.status >= 500 ? { kind: 'unavailable' } : { kind: 'network' };
  }
  if (isAuthSessionMissingError(error)) return { kind: 'sessionInvalid' };

  const code = (error as { code?: string }).code;
  const status = error.status;
  if ((code && RATE_LIMIT_CODES.has(code)) || status === 429) {
    const m = /after (\d+) seconds?/i.exec(error.message ?? '');
    return m ? { kind: 'rateLimited', retryAfterSeconds: Number(m[1]) } : { kind: 'rateLimited' };
  }
  if (code && SIGNUP_DISABLED_CODES.has(code)) return { kind: 'signupDisabled' };
  if (code && CONFIGURATION_CODES.has(code)) return { kind: 'configuration' };
  if (code && SESSION_INVALID_CODES.has(code)) return { kind: 'sessionInvalid' };
  if (typeof status === 'number' && status >= 500) return { kind: 'unavailable' };
  return { kind: 'unknown' };
}

/**
 * Maps a failed signInWithIdToken to a result. Anything the server rejects that
 * is not configuration or rate limiting means the ID token was not accepted
 * (expired, wrong audience, replayed nonce...): `invalidToken`.
 */
export function classifyIdTokenError(error: unknown): { kind: AuthErrorKind; retryAfterSeconds?: number } {
  const base = classifyAuthError(error);
  if (base.kind === 'network' || base.kind === 'rateLimited' || base.kind === 'configuration' || base.kind === 'signupDisabled' || base.kind === 'unavailable') {
    return base;
  }
  if (isAuthApiError(error) && typeof error.status === 'number' && error.status >= 400 && error.status < 500) {
    return { kind: 'invalidToken' };
  }
  return base;
}

const GOOGLE_ERROR_KINDS: Record<GoogleErrorKind, AuthErrorKind> = {
  notConfigured: 'notConfigured',
  unsupported: 'unsupportedDevice',
  noAccount: 'noGoogleAccount',
  failed: 'googleFailed',
  invalidResponse: 'configuration',
  unknown: 'unknown',
};

/** The session state machine. Pure. */
export function nextAuthState(prev: AuthState, event: AuthEvent): AuthState {
  switch (event.type) {
    case 'session':
      return { status: 'signedIn', userId: event.userId, email: event.email, offline: false };
    case 'offline':
      return { status: 'signedIn', userId: event.userId, email: event.email, offline: true };
    case 'noSession':
      // A session that disappears without an explicit sign-out was removed by
      // supabase-js after the server rejected its refresh token.
      if (prev.status === 'signedIn') return { status: 'signedOut', reason: 'expired' };
      if (prev.status === 'signedOut') return prev;
      return { status: 'signedOut', reason: 'none' };
    case 'ended':
      return { status: 'signedOut', reason: event.reason };
  }
}

/** The user whose session ended in this transition (sign-out or switch), if any. */
export function endedUserId(prev: AuthState, next: AuthState): string | null {
  if (prev.status !== 'signedIn') return null;
  if (next.status === 'signedIn' && next.userId === prev.userId) return null;
  return prev.userId;
}

function sameState(a: AuthState, b: AuthState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function identityOf(user: Pick<User, 'id' | 'email'> | null | undefined) {
  return user?.id ? { userId: user.id, email: user.email ?? null } : null;
}

// ------------------------------------------------------------------ service

export type AuthService = ReturnType<typeof createAuthService>;

export function createAuthService(client: AuthClient, options: AuthServiceOptions) {
  const { storage, storageKey } = options;
  const hooks = options.onSessionEnded ?? [];
  const bindAccount = options.bindAccount;
  const onSessionConfirmed = options.onSessionConfirmed;
  const google = options.google;
  let signInInFlight: Promise<AuthResult<{ userId: string }>> | null = null;
  /** Clears the device's Google sign-in state (account picker next time). Never throws. */
  const clearGoogle = async () => {
    try {
      await google?.signOut();
    } catch {
      // best effort
    }
  };
  /** Persisted while a sign-out is in progress: start() finishes an interrupted one. */
  const pendingSignOutKey = `${storageKey}-signout-pending`;
  const sessionTimeoutMs = options.sessionTimeoutMs ?? DEFAULT_SESSION_TIMEOUT_MS;

  let state: AuthState = { status: 'loading' };
  const listeners = new Set<(s: AuthState) => void>();
  let authSubscription: { unsubscribe: () => void } | null = null;
  let checkingPendingSignOut = false;
  let signingOut = false;
  /** Account device state is bound to: undefined = not decided yet (restoring). */
  let bound: string | null | undefined;
  /** Sign-out already ran the session-ended hooks for this account. */
  let endedHooksDoneFor: string | null = null;

  const runEndedHooks = async (userId: string) => {
    await clearGoogle();
    for (const hook of hooks) {
      try {
        await hook(userId);
      } catch {
        // a failing hook must not block sign-out; it is not logged (may carry user data)
      }
    }
  };
  const bindTo = async (userId: string | null) => {
    if (bound === userId) return true;
    bound = undefined;
    try {
      if (await bindAccount?.(userId) === false) return false;
      bound = userId;
      return true;
    } catch {
      return false;
    }
  };

  // Bumped whenever a session ends (sign-out, expiry, revocation). A read that
  // started under an older generation may describe a session that no longer
  // exists, so its result is discarded instead of signing the user back in.
  let generation = 0;
  let readEpoch = 0;
  let signOutInFlight: Promise<AuthResult<{ revokedOnServer: boolean }>> | null = null;

  // Every transition goes through this queue: hooks for an ended session finish
  // before the new state is published, and transitions never interleave.
  let queue: Promise<unknown> = Promise.resolve();
  const transition = (event: AuthEvent, startedAt?: number): Promise<AuthState> => {
    const run = queue.then(async () => {
      if (startedAt !== undefined && startedAt !== generation) return state; // stale read
      const prev = state;
      let next = nextAuthState(prev, event);
      if (prev.status === 'signedIn' && next.status !== 'signedIn') generation += 1;
      const ended = endedUserId(prev, next);
      if (ended) {
        readEpoch += 1;
        if (endedHooksDoneFor === ended) endedHooksDoneFor = null;
        else await runEndedHooks(ended);
      }
      if (next.status === 'signedIn') await bindTo(next.userId);
      else if (next.status === 'signedOut' && !(await bindTo(null))) {
        next = { status: 'signedOut', reason: 'captureCleanupPending' };
      }
      if (event.type === 'session' && event.confirmed && next.status === 'signedIn' &&
          bound === next.userId && !signingOut && (startedAt === undefined || startedAt === generation) && onSessionConfirmed) {
        try {
          await onSessionConfirmed(next.userId);
        } catch {
          // a failed renewal only means capture stops earlier
        }
      }
      state = next;
      if (!sameState(prev, next)) {
        for (const listener of listeners) {
          try {
            listener(next);
          } catch {
            // listeners are UI; isolate their failures
          }
        }
      }
      return next;
    });
    queue = run.catch(() => undefined);
    return run;
  };

  const fail = <T>(kind: AuthErrorKind, retryAfterSeconds?: number): AuthResult<T> =>
    retryAfterSeconds === undefined ? { ok: false, error: kind } : { ok: false, error: kind, retryAfterSeconds };

  /** Identity of the session stored on this device, without using it (for offline state). */
  const readStoredIdentity = async () => {
    try {
      const raw = await storage.getItem(storageKey);
      if (!raw) return null;
      return identityOf(JSON.parse(raw)?.user);
    } catch {
      return null;
    }
  };

  async function cleanupDevicePush(leaving: string | null) {
    const remove = options.removeDevicePushToken;
    if (!remove) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        (async () => {
          const raw = await storage.getItem(storageKey);
          if (!raw || abort.signal.aborted) return;
          const session: Session = JSON.parse(raw);
          const id = session.user?.id;
          if (typeof id !== 'string' || (leaving !== null && id !== leaving) ||
              typeof session.access_token !== 'string' || !session.access_token) return;
          await remove(id, session.access_token, abort.signal);
        })(),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => { abort.abort(); resolve(); }, options.pushCleanupTimeoutMs ?? 1800);
        }),
      ]);
    } catch {
      // Push cleanup is best effort. Never retain credentials for a retry.
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Ends this device's session: revokes it on the server when reachable, and
   * always removes it (and any PKCE verifier) from secure storage.
   */
  const clearLocalSession = async (): Promise<{ revokedOnServer: boolean; clearedLocally: boolean }> => {
    const wasSigningOut = signingOut;
    signingOut = true;
    let revokedOnServer = false;
    let clearedLocally = true;
    try {
      try {
        const { error } = await client.auth.signOut({ scope: 'local' });
        revokedOnServer = !error;
      } catch {
        revokedOnServer = false;
      }
      // Whatever the server said, nothing of this session may remain on the device.
      for (const key of [storageKey, `${storageKey}-code-verifier`, `${storageKey}-user`]) {
        try {
          await storage.removeItem(key);
        } catch {
          try {
            await storage.removeItem(key);
          } catch {
            if (key === storageKey) clearedLocally = false;
          }
        }
      }
      // Lets supabase-js drop its own in-memory bookkeeping and discard any refresh
      // still in flight (no network call: there is no session left to revoke).
      try {
        await client.auth.signOut({ scope: 'local' });
      } catch {
        // already cleared above
      }
    } finally {
      signingOut = wasSigningOut;
    }
    return { revokedOnServer, clearedLocally };
  };

  const onAuthChange = (event: string, session: Session | null) => {
    if (checkingPendingSignOut || event === 'INITIAL_SESSION') return;
    if (event === 'SIGNED_OUT') {
      // Our own sign-out publishes its state; otherwise supabase-js removed the
      // session because the server rejected its refresh token.
      if (!signingOut) void transition({ type: 'noSession' });
      return;
    }
    const id = identityOf(session?.user);
    if (signingOut || (state.status === 'signedOut' && state.reason === 'captureCleanupPending')) return;
    if (id && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED')) {
      // Supabase can emit SIGNED_IN when loading a cached session.
      void transition({ type: 'session', ...id, confirmed: event === 'TOKEN_REFRESHED' ? true : undefined }, generation);
    }
  };

  const service = {
    /** Current state (no tokens). */
    getState(): AuthState {
      return state;
    },

    /** Lets data reads discard results even after a sign-out and sign-in to the same account. */
    getReadGeneration(userId: string): number | null {
      return !signingOut && state.status === 'signedIn' && state.userId === userId ? readEpoch : null;
    },

    /** Listen to state changes. Returns an unsubscribe function. */
    subscribe(listener: (s: AuthState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Subscribes to Supabase auth events and resolves the initial state. Idempotent. */
    async start(): Promise<AuthState> {
      checkingPendingSignOut = true;
      if (!authSubscription) {
        const { data } = client.auth.onAuthStateChange(onAuthChange);
        authSubscription = data.subscription;
      }
      let pending: string | null = null;
      try {
        pending = await storage.getItem(pendingSignOutKey);
      } catch {
        pending = null;
      } finally {
        checkingPendingSignOut = false;
      }
      if (pending) {
        // The app died during a sign-out: finish it instead of restoring the session.
        await service.signOut();
      }
      return pending ? state : service.getSession();
    },

    stop(): void {
      authSubscription?.unsubscribe();
      authSubscription = null;
    },

    /** Restores the stored session (refreshing it if expired) and returns the state. */
    async getSession(): Promise<AuthState> {
      const startedAt = generation;
      let session: Session | null = null;
      let error: unknown = null;
      const TIMED_OUT = Symbol('timedOut');
      let timer: ReturnType<typeof setTimeout> | undefined;
      const outcome = await Promise.race([
        client.auth.getSession().then(
          (r) => r,
          (e: unknown) => ({ data: { session: null }, error: e })
        ),
        new Promise<typeof TIMED_OUT>((resolve) => {
          timer = setTimeout(() => resolve(TIMED_OUT), sessionTimeoutMs);
        }),
      ]);
      clearTimeout(timer);

      if (outcome === TIMED_OUT) {
        // Still refreshing (slow or no network): answer from what is stored.
        const stored = await readStoredIdentity();
        return transition(stored ? { type: 'offline', ...stored } : { type: 'noSession' }, startedAt);
      }
      session = outcome.data.session;
      error = outcome.error;

      const id = identityOf(session?.user);
      if (id) return transition({ type: 'session', ...id }, startedAt);

      if (error && isTransientAuthError(error)) {
        const stored = await readStoredIdentity();
        if (stored) return transition({ type: 'offline', ...stored }, startedAt);
        return transition({ type: 'noSession' }, startedAt);
      }
      if (error && !isAuthRefreshDiscardedError(error)) {
        // The refresh token was rejected; supabase-js has already removed the session.
        await clearLocalSession();
        return transition({ type: 'ended', reason: 'expired' });
      }
      return transition({ type: 'noSession' });
    },

    /**
     * Confirms the session with the server (getUser). A revoked session or a
     * deleted user is cleared from the device; network failures change nothing.
     */
    async validateSession(): Promise<AuthState> {
      // Captured first: supabase-js may emit SIGNED_OUT while getUser runs.
      if (signingOut || state.status !== 'signedIn') return state;
      const userId = state.userId;
      const startedAt = generation;
      try {
        const { data, error } = await client.auth.getUser();
        const id = identityOf(data?.user);
        if (signingOut || (state.status === 'signedIn' &&
            (state.userId !== userId || startedAt !== generation))) return state;
        if (!error && id?.userId === userId) {
          return transition({ type: 'session', ...id, confirmed: true }, startedAt);
        }
        // `session_not_found` surfaces as AuthSessionMissingError (supabase-js has
        // then already removed the session); it is a revocation if we had one.
        if (error && (isAuthSessionMissingError(error) || isSessionRejected(error))) {
          await clearLocalSession();
          return transition({ type: 'ended', reason: 'revoked' });
        }
        if (error && isTransientAuthError(error) && state.status === 'signedIn') {
          return transition({ type: 'offline', userId: state.userId, email: state.email }, startedAt);
        }
      } catch {
        // network-level exception: leave the state as it is
      }
      return state;
    },

    /**
     * Signs in with Google: account picker, then signInWithIdToken. Creates the
     * account on first use. Refused while signed in (`alreadySignedIn`): switching
     * accounts is signOut() then sign-in. Concurrent calls (double taps) share one
     * attempt. Cancelling the picker resolves `cancelled` (not an error to show).
     */
    signInWithGoogle(): Promise<AuthResult<{ userId: string }>> {
      if (state.status === 'signedIn') return Promise.resolve(fail('alreadySignedIn'));
      if (signInInFlight) return signInInFlight;
      const run = (async (): Promise<AuthResult<{ userId: string }>> => {
        if (!google?.isConfigured) return fail('notConfigured');
        if (state.status === 'signedOut' && state.reason === 'captureCleanupPending') {
          const cleanup = await service.signOut();
          if (!cleanup.ok) return cleanup;
        }
        const startedAt = generation;
        const result = await google.requestIdToken();
        if (result.type === 'cancelled') return fail('cancelled');
        if (result.type === 'error') return fail(GOOGLE_ERROR_KINDS[result.kind]);
        // A sign-out (or another account) while the picker was open wins.
        if (signingOut || startedAt !== generation || (state as AuthState).status === 'signedIn') {
          await clearGoogle();
          return fail('cancelled');
        }
        try {
          // Raw nonce to Supabase; Google received its SHA-256 (the token's nonce claim).
          const { data, error } = await client.auth.signInWithIdToken({
            provider: 'google',
            token: result.idToken,
            nonce: result.nonce,
          });
          // A sign-out that started during the exchange wins. supabase-js may have
          // saved the new session after that sign-out cleared storage: wait for the
          // sign-out, then revoke and remove the new session too.
          if (signingOut || startedAt !== generation) {
            await signOutInFlight?.catch(() => undefined);
            if (!error) await clearLocalSession();
            await clearGoogle();
            return fail('cancelled');
          }
          if (error) {
            // Not signed in: forget the Google choice so a retry shows the picker.
            await clearGoogle();
            const { kind, retryAfterSeconds } = classifyIdTokenError(error);
            return fail(kind, retryAfterSeconds);
          }
          const id = identityOf(data.session?.user);
          if (!id) {
            await clearGoogle();
            return fail('unknown');
          }
          // A marker left by an earlier sign-out (whose removal failed) must not
          // sign this new account out on the next launch.
          try {
            await storage.removeItem(pendingSignOutKey);
          } catch {
            // harmless: at worst the next launch asks to sign in again
          }
          await transition({ type: 'session', ...id, confirmed: true }, startedAt);
          if (signingOut || startedAt !== generation) {
            // sign-out raced the final step: undo
            await signOutInFlight?.catch(() => undefined);
            await clearLocalSession();
            await clearGoogle();
            return fail('cancelled');
          }
          return { ok: true, value: { userId: id.userId } };
        } catch {
          await clearGoogle();
          return fail('network');
        }
      })();
      signInInFlight = run;
      run.finally(() => {
        if (signInInFlight === run) signInInFlight = null;
      });
      return run;
    },

    /**
     * Signs out this device. Always clears the local session and runs the
     * session-ended hooks, even offline; `revokedOnServer` says whether the
     * server also invalidated the refresh token.
     */
    signOut(): Promise<AuthResult<{ revokedOnServer: boolean }>> {
      // Concurrent calls (double tap, sign-out during a switch) share one run.
      if (signOutInFlight) return signOutInFlight;
      generation += 1; // reads already in flight can no longer restore this session
      signingOut = true; // session events can no longer re-activate the account
      const leaving = state.status === 'signedIn' ? state.userId : null;
      const run = (async (): Promise<AuthResult<{ revokedOnServer: boolean }>> => {
        try {
          // 1. Remember that a sign-out is in progress (survives process death).
          try {
            await storage.setItem(pendingSignOutKey, '1');
          } catch {
            // best effort: the rest of the sign-out still runs
          }
          // 2. Stop notification capture and unbind the account's device state
          //    now, before any (possibly slow) network request.
          const captureStopped = await bindTo(null);
          if (captureStopped) await cleanupDevicePush(leaving);
          if (leaving) {
            await runEndedHooks(leaving);
            endedHooksDoneFor = leaving;
          }
          // 3. Revoke on the server when reachable; always clear the device,
          //    including its Google sign-in state (account picker next time).
          const { revokedOnServer, clearedLocally } = await clearLocalSession();
          await clearGoogle();
          // 4. Publish signed out.
          await transition({ type: 'ended', reason: 'signedOut' });
          endedHooksDoneFor = null;
          if (clearedLocally && bound === null) {
            try {
              await storage.removeItem(pendingSignOutKey);
            } catch {
              // a leftover marker only makes the next start sign out again
            }
          }
          if (!clearedLocally) return fail('storageError');
          if (bound !== null) return fail('captureCleanupPending');
          return { ok: true, value: { revokedOnServer } };
        } finally {
          signingOut = false;
        }
      })();
      signOutInFlight = run;
      run.finally(() => {
        if (signOutInFlight === run) signOutInFlight = null;
      });
      return run;
    },
  };

  return service;
}

// ------------------------------------------------------------------ app instance

export const pushDevice = pinnedSupabase && supabase
  ? createPushDevice(supabase, secureSessionStorage,
      (id): number | null => authService?.getReadGeneration(id) ?? null, pinnedSupabase)
  : null;

/** The app auth service, or null until Supabase is configured. */
export const authService: AuthService | null = supabase
  ? createAuthService(supabase, {
      storage: secureSessionStorage,
      storageKey: AUTH_STORAGE_KEY,
      removeDevicePushToken: pushDevice?.cleanup,
      // The Expense Inbox and native notification capture follow the account:
      // capture runs only for a signed-in account and stops (awaited) the moment
      // a sign-out begins or a session ends.
      bindAccount: (userId) => {
        widgetAccess.bind(userId);
        return InboxService.setActiveUser(userId);
      },
      // Capture stays authorised only while the session keeps being confirmed
      // online (lease, see CAPTURE_LEASE_MS); it stops on its own otherwise.
      onSessionConfirmed: (userId) => InboxService.renewCaptureLease(userId),
      google: googleAuth,
      onSessionEnded: [() => widgetAccess.bind(null)],
    })
  : null;
