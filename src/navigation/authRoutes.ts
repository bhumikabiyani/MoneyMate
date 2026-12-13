import type { AuthState } from '../services/auth';

/**
 * Which navigation tree the app shows for an auth state.
 * - restoring: the stored session is still being read; render nothing (the native
 *   splash stays up), so a signed-in user never sees the sign-in screen flash.
 * - signedOut: only the sign-in screens exist.
 * - signedIn: only the authenticated screens exist. Legacy (device-id) financial
 *   screens are never part of this tree.
 */
export type RootRoute = 'restoring' | 'signedOut' | 'signedIn';

export function routeForAuth(state: AuthState): RootRoute {
  switch (state.status) {
    case 'loading':
      return 'restoring';
    case 'signedIn':
      return state.userId ? 'signedIn' : 'signedOut';
    default:
      return 'signedOut';
  }
}

/**
 * Key for the navigation container: a different user (or signing out) remounts
 * the whole tree, so no screen state, params or history survive an account change.
 */
export function navigationKeyFor(state: AuthState): string {
  const route = routeForAuth(state);
  return route === 'signedIn' && state.status === 'signedIn' ? `user:${state.userId}` : route;
}
