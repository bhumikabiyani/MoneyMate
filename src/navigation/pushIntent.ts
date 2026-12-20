export type PushAuth =
  | { status: 'loading' | 'signedOut' }
  | { status: 'signedIn'; accountId: string; epoch: number };

export type PushTarget = {
  id: number; accountId: string; epoch: number; spaceId: string | null;
  shortcut?: 'add-expense' | 'saved';
};

export function pushSpaceId(data: unknown): string | null {
  if (!data || typeof data !== 'object' || Object.keys(data).length !== 1 || !('spaceId' in data)) return null;
  const id = data.spaceId;
  return typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)
    ? id.toLowerCase() : null;
}

/** Waits between attempts to authorize a tap whose check failed for a transient reason. */
export const AUTHORIZE_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000] as const;

export function createPushIntent(readAuth: () => PushAuth) {
  let previous: PushAuth = { status: 'loading' };
  let waiting: Pick<PushTarget, 'spaceId' | 'shortcut'> | null = null;
  let pending: PushTarget | null = null;
  let revision = 0;
  /** The tap whose access check is running; navigating by hand while it runs drops it. */
  let authorizing: number | null = null;
  const seen = new Set<string>();
  const listeners = new Set<() => void>();
  const publish = (target: PushTarget | null) => {
    if (pending === target) return;
    pending = target;
    for (const listener of listeners) listener();
  };
  const bind = (auth: Extract<PushAuth, { status: 'signedIn' }>, target: Pick<PushTarget, 'spaceId' | 'shortcut'>) => ({
    id: ++revision, accountId: auth.accountId, epoch: auth.epoch, ...target,
  });

  function syncAuth() {
    const auth = readAuth();
    if (auth.status === 'signedIn') {
      if (pending && (pending.accountId !== auth.accountId || pending.epoch !== auth.epoch)) publish(null);
      // Only a true cold restore may carry a tap across the loading state.
      if (previous.status === 'loading' && waiting) publish(bind(auth, waiting));
      waiting = null;
    } else if (auth.status === 'signedOut') {
      waiting = null;
      publish(null);
    }
    previous = auth;
    return auth;
  }

  function isCurrent(target: PushTarget) {
    const auth = readAuth();
    return pending?.id === target.id && auth.status === 'signedIn' &&
      auth.accountId === target.accountId && auth.epoch === target.epoch;
  }

  return {
    syncAuth,
    receive(responseId: string, data: unknown) {
      const auth = syncAuth();
      const spaceId = pushSpaceId(data);
      if (!spaceId || !responseId || seen.has(responseId)) return;
      seen.add(responseId);
      if (seen.size > 100) seen.delete(seen.values().next().value!);
      if (auth.status === 'loading') { ++revision; waiting = { spaceId }; }
      else if (auth.status === 'signedIn') publish(bind(auth, { spaceId }));
    },
    receiveShortcut(link: string | null, expectedRevision?: number) {
      const auth = syncAuth();
      if (!link || (expectedRevision !== undefined && expectedRevision !== revision)) return;
      const match = /^moneymateapp:\/\/\/?(saved|add-expense|(?:space|group)\/([a-f0-9-]+))(?:\?space=([a-f0-9-]+))?$/i.exec(link);
      if (!match) return;
      const submitted = match[2] ?? match[3];
      const spaceId = submitted ? pushSpaceId({ spaceId: submitted }) : null;
      if (submitted && !spaceId) return;
      const route = match[1].toLowerCase();
      const shortcut = route === 'saved' || route === 'add-expense' ? route : undefined;
      if ((!shortcut && !spaceId) || (shortcut === 'saved' && submitted)) return;
      if (auth.status === 'loading') { ++revision; waiting = { spaceId, shortcut }; }
      else if (auth.status === 'signedIn') publish(bind(auth, { spaceId, shortcut }));
    },
    initialRevision: () => revision,
    snapshot: () => pending,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    isCurrent,
    dismiss(target: PushTarget) {
      if (pending?.id === target.id) publish(null);
    },
    /**
     * The person navigated. A tap still waiting for its access check (retries can take
     * 15 s) must not pull them into a space afterwards, so it is dropped. A tap already
     * authorized is being opened by the app itself and is kept.
     */
    userNavigated() {
      if (pending !== null && pending.id === authorizing) publish(null);
    },
    /**
     * Checks the account can still open the target's space. A tap that cold-starts the app
     * arrives while the session is refreshing and the network may not be up yet, so a
     * failure that `retryable` accepts is tried again with backoff while the tap is still
     * current. Only a definite answer (no access, or retries used up) drops it.
     */
    async authorize(target: PushTarget, check: (accountId: string, spaceId: string) => Promise<boolean>, retry?: {
      retryable(error: unknown): boolean; delaysMs?: readonly number[]; wait?(ms: number): Promise<void>;
    }) {
      const spaceId = target.spaceId;
      if (!isCurrent(target)) return false;
      if (spaceId === null) return true;
      const delays = retry?.delaysMs ?? AUTHORIZE_RETRY_DELAYS_MS;
      const wait = retry?.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
      authorizing = target.id;
      try {
        for (let attempt = 0; ; attempt++) {
          try { return await check(target.accountId, spaceId) && isCurrent(target); }
          catch (error) {
            if (!retry?.retryable(error) || attempt >= delays.length) return false;
          }
          await wait(delays[attempt]);
          if (!isCurrent(target)) return false;
        }
      } finally {
        if (authorizing === target.id) authorizing = null;
      }
    },
  };
}
