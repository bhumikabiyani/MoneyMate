/**
 * Screen-load coordination, free of React so it can be unit-tested in Node.
 *
 * Problems this solves for data screens:
 * - Stale responses: a slow response for an older request (previous filter,
 *   previous group, previous user) must never overwrite a newer one.
 * - Duplicate requests: focusing a tab while its load is still running should
 *   reuse that load instead of starting another.
 * - Honest failures: a failed load keeps the last good data (if any) and
 *   reports an error; it is never presented as an empty / zero result.
 */

// ==========================================
// REQUEST GATE (low level)
// ==========================================

export interface GateTicket {
  readonly key: string;
  readonly seq: number;
}

/**
 * Hands out tickets; only the most recently issued ticket is "current".
 * A response is applied only if its ticket is still current.
 */
export class RequestGate {
  private seq = 0;
  private inFlight: { ticket: GateTicket; promise: Promise<unknown> } | null = null;

  /** Starts a new request, superseding any earlier one. */
  begin(key: string): GateTicket {
    this.seq += 1;
    return { key, seq: this.seq };
  }

  isCurrent(ticket: GateTicket): boolean {
    return ticket.seq === this.seq;
  }

  /** Marks everything issued so far as stale (e.g. on unmount or context change). */
  invalidate(): void {
    this.seq += 1;
    this.inFlight = null;
  }

  /** The in-flight promise for `key`, if the current request is for that key. */
  sharedFor(key: string): Promise<unknown> | null {
    if (this.inFlight && this.inFlight.ticket.key === key && this.isCurrent(this.inFlight.ticket)) {
      return this.inFlight.promise;
    }
    return null;
  }

  track(ticket: GateTicket, promise: Promise<unknown>): void {
    this.inFlight = { ticket, promise };
  }

  settle(ticket: GateTicket): void {
    if (this.inFlight && this.inFlight.ticket.seq === ticket.seq) this.inFlight = null;
  }
}

// ==========================================
// LOAD CONTROLLER (state for one data screen)
// ==========================================

export interface LoadState<T> {
  /** Last successfully loaded data (kept across failed refreshes). */
  data: T | null;
  /** Key the data was loaded for. */
  dataKey: string | null;
  /** Error from the latest completed request, if it failed. */
  error: unknown;
  errorKey: string | null;
  /** A request is running. */
  pending: boolean;
  pendingKey: string | null;
  /** A user-initiated (pull-to-refresh) request is running. */
  refreshing: boolean;
}

export const initialLoadState: LoadState<never> = {
  data: null,
  dataKey: null,
  error: null,
  errorKey: null,
  pending: false,
  pendingKey: null,
  refreshing: false,
};

export interface RunOptions {
  /**
   * Start a fresh request even if one for the same key is in flight (use after
   * a mutation, so the data reflects it). The older request becomes stale.
   */
  force?: boolean;
  /** Show the pull-to-refresh indicator for this request. */
  refreshing?: boolean;
  /** Discard results for this key older than a request that returns this error. */
  discardCachedDataOnError?: (error: unknown) => boolean;
}

export class LatestLoadController<T> {
  private gate = new RequestGate();
  private state: LoadState<T> = { ...initialLoadState };
  private active = true;
  private lifetime = 0;
  private dataSequence = 0;

  constructor(private readonly onChange: (state: LoadState<T>) => void) {}

  getState(): LoadState<T> {
    return this.state;
  }

  /** (Re)enable state updates, e.g. on (re)mount. */
  activate(): void {
    this.active = true;
  }

  /** Stop all state updates and mark in-flight requests stale (unmount). */
  dispose(): void {
    this.active = false;
    this.lifetime += 1;
    this.gate.invalidate();
  }

  private set(patch: Partial<LoadState<T>>): void {
    this.state = { ...this.state, ...patch };
    if (this.active) this.onChange(this.state);
  }

  /**
   * Loads data for `key`. Resolves when this request settles (success, failure
   * or superseded); never rejects; errors are reported through state.
   */
  run(key: string, fetcher: () => Promise<T>, opts: RunOptions = {}): Promise<void> {
    if (!opts.force) {
      const shared = this.gate.sharedFor(key);
      if (shared) {
        if (opts.refreshing && !this.state.refreshing) this.set({ refreshing: true });
        return shared as Promise<void>;
      }
    }

    const ticket = this.gate.begin(key);
    const lifetime = this.lifetime;
    this.set({ pending: true, pendingKey: key, refreshing: Boolean(opts.refreshing) });

    const promise = (async () => {
      try {
        const data = await fetcher();
        if (!this.active || !this.gate.isCurrent(ticket)) return;
        this.dataSequence = ticket.seq;
        this.set({ data, dataKey: key, error: null, errorKey: null });
      } catch (error) {
        if (!this.active || lifetime !== this.lifetime) return;
        const discard = this.state.dataKey === key && this.dataSequence < ticket.seq &&
          opts.discardCachedDataOnError?.(error);
        // An older denial can invalidate cached rows without taking over the latest request.
        if (!this.gate.isCurrent(ticket)) {
          if (discard) this.set({ data: null, dataKey: null });
          return;
        }
        this.set({
          error: error ?? new Error('Unknown error'),
          errorKey: key,
          ...(discard ? { data: null, dataKey: null } : {}),
        });
      } finally {
        if (this.gate.isCurrent(ticket)) {
          this.gate.settle(ticket);
          this.set({ pending: false, pendingKey: null, refreshing: false });
        }
      }
    })();

    this.gate.track(ticket, promise);
    return promise;
  }
}

// ==========================================
// VIEW DERIVATION
// ==========================================

export type LoadView<T> =
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | { kind: 'content'; data: T; staleError: unknown | null };

/**
 * What a screen should render for `key`:
 * - content: data for this key exists. If the latest refresh for this key
 *   failed, `staleError` is set so the screen can say the figures may be
 *   out of date (they are still the last *successful* figures, never zeros).
 * - error: no data for this key and the load failed: show an error + retry,
 *   NOT an empty state.
 * - loading: no data for this key yet (first load, or a different
 *   filter/group/user than what is cached): full-screen spinner.
 */
export function deriveLoadView<T>(state: LoadState<T>, key: string): LoadView<T> {
  const hasData = state.data !== null && state.dataKey === key;
  const failedForKey = state.error != null && state.errorKey === key;

  if (hasData) {
    return { kind: 'content', data: state.data as T, staleError: failedForKey ? state.error : null };
  }
  if (failedForKey && !(state.pending && state.pendingKey === key)) {
    return { kind: 'error', error: state.error };
  }
  return { kind: 'loading' };
}

/** Short, user-facing description of a load failure. */
export function describeLoadError(error: unknown): string {
  const message = (error as any)?.message;
  if (typeof message === 'string' && /network|fetch|timeout|offline/i.test(message)) {
    return 'Check your internet connection and try again.';
  }
  return 'Something went wrong while loading. Please try again.';
}

/**
 * Last loaded data, but only if it was loaded for a key starting with `prefix`
 * (e.g. `analytics:<userId>:`). Lets a screen keep showing non-period-specific
 * parts (filter chips, pickers) while another filter loads, without ever
 * showing data that belonged to a different user.
 */
export function dataForPrefix<T>(state: LoadState<T>, prefix: string): T | null {
  return state.data !== null && state.dataKey !== null && state.dataKey.startsWith(prefix) ? state.data : null;
}
