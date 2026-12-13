/**
 * Sign in with Google through Android Credential Manager (issue #8; API contract §1).
 *
 * Uses the app's own native module (`modules/google-credential`, Google's
 * androidx.credentials + googleid libraries; no third-party or paid SDK):
 * - requestIdToken(): Google's account chooser with a fresh nonce per attempt.
 *   Resolves the ID token and the RAW nonce; the token's `nonce` claim is the
 *   SHA-256 of that raw value, which Supabase recomputes and compares (nonce
 *   validation stays ON in Supabase). One chooser at a time: concurrent calls
 *   share it. Every outcome is mapped to a small result; nothing throws.
 * - signOut(): clearCredentialState(), so the chooser is shown next time
 *   (switching accounts). Best effort, never throws, works offline.
 *
 * The ID token and raw nonce are returned to the caller only: never stored,
 * cached or logged.
 */
import * as GoogleCredential from 'google-credential';

export type GoogleErrorKind =
  | 'notConfigured' // no Web client ID in this build
  | 'unsupported' // no Google Play services / credential provider on this device
  | 'noAccount' // no usable Google account (or none added)
  | 'failed' // Credential Manager failed (often a client ID / package / SHA-1 mismatch, or no network)
  | 'invalidResponse' // not a Google ID token credential
  | 'unknown';

export type GoogleTokenResult =
  | { type: 'token'; idToken: string; nonce: string }
  | { type: 'cancelled' }
  | { type: 'error'; kind: GoogleErrorKind };

/** The native surface this service uses (injected in tests). */
export interface GoogleCredentialModule {
  readonly isGoogleCredentialAvailable: boolean;
  signIn(webClientId: string): Promise<{ idToken: string; rawNonce: string }>;
  signOut(): Promise<boolean>;
}

const CODE_TO_RESULT: Record<string, GoogleTokenResult> = {
  CANCELLED: { type: 'cancelled' },
  IN_PROGRESS: { type: 'cancelled' }, // a chooser is already open: the same attempt
  INTERRUPTED: { type: 'cancelled' }, // the user can simply tap again
  NO_ACTIVITY: { type: 'cancelled' }, // app went to the background before the chooser opened
  NO_CREDENTIAL: { type: 'error', kind: 'noAccount' },
  UNSUPPORTED: { type: 'error', kind: 'unsupported' },
  INVALID_RESPONSE: { type: 'error', kind: 'invalidResponse' },
  NOT_CONFIGURED: { type: 'error', kind: 'notConfigured' },
  FAILED: { type: 'error', kind: 'failed' },
};

/** Maps a native rejection to a result by its code only (messages may carry account data). */
export function classifyCredentialError(error: unknown): GoogleTokenResult {
  const code = (error as { code?: unknown } | null)?.code;
  return (typeof code === 'string' && CODE_TO_RESULT[code]) || { type: 'error', kind: 'unknown' };
}

const NONCE_PATTERN = /^[0-9a-f]{64}$/;

export type GoogleAuth = ReturnType<typeof createGoogleAuth>;

export function createGoogleAuth(native: GoogleCredentialModule, options: { webClientId: string | undefined | null }) {
  const webClientId = (options.webClientId ?? '').trim();
  let inFlight: Promise<GoogleTokenResult> | null = null;

  const prompt = async (): Promise<GoogleTokenResult> => {
    if (!webClientId) return { type: 'error', kind: 'notConfigured' };
    if (!native.isGoogleCredentialAvailable) return { type: 'error', kind: 'unsupported' };
    try {
      const result = await native.signIn(webClientId);
      const idToken = result?.idToken;
      const nonce = result?.rawNonce;
      if (typeof idToken !== 'string' || idToken === '') return { type: 'error', kind: 'invalidResponse' };
      // The raw nonce is required for Supabase's nonce check; never sign in without one.
      if (typeof nonce !== 'string' || !NONCE_PATTERN.test(nonce)) return { type: 'error', kind: 'invalidResponse' };
      return { type: 'token', idToken, nonce };
    } catch (e) {
      return classifyCredentialError(e);
    }
  };

  return {
    /** True when this build has a Web client ID. */
    get isConfigured(): boolean {
      return webClientId !== '';
    },

    /** Shows Google's account chooser. Concurrent calls share one chooser. */
    requestIdToken(): Promise<GoogleTokenResult> {
      if (inFlight) return inFlight;
      const run = prompt();
      inFlight = run;
      run.finally(() => {
        if (inFlight === run) inFlight = null;
      });
      return run;
    },

    /** Clears Credential Manager's state for the app (account chooser next time). Never throws. */
    async signOut(): Promise<void> {
      try {
        await native.signOut();
      } catch {
        // nothing to clear, or no provider: nothing to do
      }
    },
  };
}

/** The app's Google sign-in (Web client ID from EAS / .env: EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID). */
export const googleAuth: GoogleAuth = createGoogleAuth(GoogleCredential, {
  webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
});
