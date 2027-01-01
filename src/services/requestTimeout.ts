/**
 * Puts a time limit on every request the app makes.
 *
 * React Native's fetch has no timeout. On mobile data a connection can die
 * without either end noticing; a request sent on it then waits forever, and so
 * does every screen waiting for it (seen as "Loading your profile" or a refresh
 * spinner that never stops). With a limit the request fails like any network
 * error, so the screen shows its usual error and retry.
 *
 * The native client (plugins/withNetworkTimeouts.js) also stops a request that
 * receives nothing for 20 s and then stops reusing the dead connection, so the
 * next attempt gets a fresh one. This limit is the backstop for the whole request.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

export class RequestTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`The request took longer than ${Math.round(timeoutMs / 1000)} seconds. Check your connection and try again.`);
    this.name = 'RequestTimeoutError';
  }
}

type Fetch = typeof fetch;

/**
 * Wraps fetch so each call is aborted after `timeoutMs` and rejects with
 * RequestTimeoutError. A caller's own signal still works and keeps its own
 * reason, whichever fires first.
 */
export function fetchWithTimeout(fetchImpl: Fetch = (...args) => fetch(...args), timeoutMs = REQUEST_TIMEOUT_MS): Fetch {
  return (input, init) => {
    const outer = init?.signal ?? null;
    if (outer?.aborted) return fetchImpl(input, init);
    const controller = new AbortController();
    let timedOut = false;
    const forward = () => controller.abort((outer as AbortSignal & { reason?: unknown }).reason);
    outer?.addEventListener('abort', forward);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const settle = () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', forward);
    };
    let request: Promise<Response>;
    try {
      request = fetchImpl(input, { ...init, signal: controller.signal });
    } catch (error) {
      settle();
      throw error;
    }
    return request.then(
      (response) => { settle(); return response; },
      (error) => {
        settle();
        throw timedOut ? new RequestTimeoutError(timeoutMs) : error;
      },
    );
  };
}
