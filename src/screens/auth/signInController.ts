/**
 * Framework-free logic for the Google sign-in screen (unit-tested in Node):
 * duplicate-tap guard, user-facing messages and state. The screen only renders
 * this state and forwards taps. Nothing here logs or touches tokens.
 */
import type { AuthErrorKind, AuthResult, SignedOutReason } from '../../services/auth';

export function signInErrorMessage(kind: AuthErrorKind, retryAfterSeconds?: number): string | null {
  switch (kind) {
    case 'cancelled':
      return null; // closing the account picker is a normal choice
    case 'network':
      return "You're offline or the connection is unstable. Check your connection and try again.";
    case 'unsupportedDevice':
      return "Google sign-in isn't available on this device. It needs up-to-date Google Play services.";
    case 'noGoogleAccount':
      return 'No Google account is available. Add a Google account in your phone settings, then try again.';
    case 'googleFailed':
      return "Google sign-in couldn't be completed. Check your connection and try again.";
    case 'configuration':
      return "Google sign-in isn't set up correctly for this version of the app. Please contact support.";
    case 'invalidToken':
      return "We couldn't verify your Google sign-in. Please try again.";
    case 'rateLimited':
      return retryAfterSeconds
        ? `Too many attempts. Try again in ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'}.`
        : 'Too many attempts. Please wait a minute and try again.';
    case 'signupDisabled':
      return 'New sign-ups are currently closed.';
    case 'unavailable':
      return 'MoneyMate is temporarily unavailable. Please try again shortly.';
    case 'notConfigured':
      return "This build of MoneyMate isn't connected to a sign-in server.";
    case 'alreadySignedIn':
      return "You're already signed in.";
    case 'sessionInvalid':
      return 'Your session has ended. Please sign in again.';
    case 'storageError':
      return "We couldn't fully clear this device's session. Please restart the app.";
    case 'captureCleanupPending':
      return "You're signed out. MoneyMate is still trying to stop notification capture. You can also turn off notification access in Android settings.";
    default:
      return 'Something went wrong. Please try again.';
  }
}

/** Notice on the sign-in screen after the app signed someone out on its own. */
export function signedOutNotice(reason: SignedOutReason): string | null {
  if (reason === 'expired') return 'Your session expired. Please sign in again.';
  if (reason === 'revoked') return 'You were signed out. Please sign in again.';
  if (reason === 'captureCleanupPending') return signInErrorMessage(reason);
  return null;
}

export interface SignInState {
  busy: boolean;
  error: string | null;
  offline: boolean;
}

export function createSignInController(deps: {
  signIn(): Promise<AuthResult<{ userId: string }>>;
  onChange?(state: SignInState): void;
}) {
  let state: SignInState = { busy: false, error: null, offline: false };
  const set = (patch: Partial<SignInState>) => {
    state = { ...state, ...patch };
    deps.onChange?.(state);
  };
  return {
    get state() {
      return state;
    },
    /** Resolves true when signed in. Taps while an attempt is running are ignored. */
    async press(): Promise<boolean> {
      if (state.busy) return false;
      set({ busy: true, error: null, offline: false });
      let result: AuthResult<{ userId: string }>;
      try {
        result = await deps.signIn();
      } catch {
        result = { ok: false, error: 'unknown' };
      }
      if (result.ok) {
        set({ busy: false });
        return true;
      }
      set({
        busy: false,
        error: signInErrorMessage(result.error, result.retryAfterSeconds),
        offline: result.error === 'network',
      });
      return false;
    },
    dismissError() {
      set({ error: null, offline: false });
    },
  };
}

export type SignInController = ReturnType<typeof createSignInController>;
