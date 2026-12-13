import type { AuthState } from '../services/auth';

/** How often a foregrounded, signed-in app re-checks its session with the server. */
export const VALIDATE_EVERY_MS = 5 * 60 * 1000;

/**
 * What to do when the app returns to the foreground (pure, unit-tested):
 * - offline session      -> 'restore' (retry the refresh now)
 * - online, last server check older than VALIDATE_EVERY_MS -> 'validate'
 *   (detects revoked sessions and deleted users)
 * - otherwise            -> null
 * Token refresh itself resumes automatically (supabase.ts restarts it on 'active').
 */
export function foregroundAction(state: AuthState, lastValidatedAt: number, now: number): 'restore' | 'validate' | null {
  if (state.status !== 'signedIn') return null;
  if (state.offline) return 'restore';
  return now - lastValidatedAt > VALIDATE_EVERY_MS ? 'validate' : null;
}
