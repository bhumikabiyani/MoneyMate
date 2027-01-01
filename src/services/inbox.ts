import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { ackDrain, beginDrain, forgetOwner, getCaptureStatus, isListenerEnabled, openAccessSettings, renewCaptureLease, setCaptureOwner } from 'expense-inbox';
import type { RawInboxEvent } from 'expense-inbox';
import { inboxConsent } from './inboxConsent';
import { parseEventToExpense, InboxItem } from './inboxParse';

/**
 * Expense Inbox
 * -------------
 * Consumes payment notifications captured natively by the notification-listener
 * module (UPI apps, bank SMS and Gmail alert notifications), parses amounts/payees
 * out of them (see inboxParse.ts), dedupes, and keeps a persistent review queue
 * on this device. There is no direct Gmail API access: email alerts are captured
 * only from the notification preview Android shows for the Gmail app.
 *
 * Lifecycle of an item: pending -> adding (expense being created) -> added,
 *                       pending -> ignored, adding -> pending (creation failed).
 *
 * Reliability rules:
 * - Every read-modify-write of a queue runs through one lock, so a background
 *   sync can never overwrite an add/ignore made while it was running.
 * - Native events are acknowledged (deleted natively) only after they have been
 *   written to storage; if the app dies in between they are delivered again and
 *   de-duplicated by id, so nothing is lost or imported twice.
 * - Ids of handled items are remembered (bounded) after the items themselves are
 *   trimmed, so a re-delivered old notification is not imported again.
 * - Queues are per account, natively and here. Natively, notifications are
 *   captured only while an account is signed in and are stored under that
 *   account (see OwnedInboxStore.kt); a drain is honoured only for the current
 *   account. Nothing captured while signed out is kept, so it can never be
 *   assigned to the next account.
 * - Work started for one account is abandoned (not written, not acknowledged)
 *   if the active account changes before it commits.
 * - Quarantine (data from before accounts, owner unknown) is never read,
 *   assigned or deleted automatically:
 *     native   files/inbox_events*            device-wide queue of earlier binaries
 *     JS       expense.inbox.v1                device-wide queue
 *     JS       expense.inbox.v2.<device-id>    per device-id-profile queues
 *   Only the v1 queue can be imported, and only with explicit user consent
 *   (importLegacyInbox({ userConfirmed: true }) after a confirmation prompt).
 */

export type { InboxItem } from './inboxParse';

/** A pending item as shown in the Inbox. */
export type PendingInboxItem = InboxItem & {
  /** An earlier attempt to add it may have succeeded (app closed mid-way): check before adding. */
  maybeAdded?: boolean;
};

/** What the home-screen widget draws for the account bound on this phone. */
export type InboxSnapshot = { accountId: string; capture: 'on' | 'off' | 'paused'; items: PendingInboxItem[] };

export class InboxClaimError extends Error {
  constructor(readonly reason: 'in-progress' | 'already-handled' | 'missing' | 'unavailable') {
    super({
      'in-progress': 'This Inbox payment is already being saved.',
      'already-handled': 'This Inbox payment has already been handled.',
      missing: 'This Inbox payment is no longer available.',
      unavailable: 'The Inbox could not save the claim. Try again before continuing.',
    }[reason]);
  }
}

export type ClaimResult = 'claimed' | 'already-added' | 'in-progress' | 'missing' | 'no-session';

const LEGACY_STORAGE_KEY = 'expense.inbox.v1'; // single device-wide queue (before per-user queues)
/**
 * How long native capture stays authorised after the account's session was last
 * confirmed with the server. If the app is not opened (or cannot confirm the
 * session) for this long, notifications stop being captured until it does.
 */
export const CAPTURE_LEASE_MS = 7 * 24 * 60 * 60 * 1000;
/** Lease renewals are written natively at most this often. */
const LEASE_RENEW_EVERY_MS = 60 * 60 * 1000;

/** Per-account queue. (v2 keys belong to device-id profiles and are quarantined.) */
const storageKeyFor = (userId: string) => `expense.inbox.v3.${userId}`;

/** Proof that the user confirmed importing the pre-account inbox. */
export type LegacyImportConsent = { userConfirmed: true };

export const INBOX_LIMITS = {
  /** Handled items kept (newest first) for de-duplication and history. */
  maxProcessed: 100,
  /** Pending items are never trimmed before processed ones; this is only a safety cap. */
  maxPending: 300,
  /** Ids of handled items remembered after the items are trimmed. */
  maxSeenIds: 1000,
  /** An 'adding' claim older than this is treated as interrupted. */
  claimStaleMs: 2 * 60 * 1000,
  /** Same payment reported by two different apps within this window = one payment. */
  twinWindowMs: 15 * 60 * 1000,
  /** Native batches drained per sync. */
  maxDrainRounds: 5,
};

interface InboxStore {
  version: 2;
  items: InboxItem[];
  seen: string[];
}

class StaleSessionError extends Error {
  constructor() {
    super('Inbox session changed');
  }
}

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

const normPayee = (p: string) => p.toLowerCase().replace(/\s+/g, ' ').trim();

/** Payment apps / wallets: the app that made the payment. */
const UPI_APP_LABELS = new Set(['GPay', 'Paytm', 'PhonePe', 'BHIM', 'Amazon Pay', 'MobiKwik', 'Freecharge', 'Airtel', 'PayZapp']);
/**
 * 'app' = the payment app's own notification; 'bank' = the account side (bank SMS,
 * bank app, alert email). One payment produces at most one of each, so only an
 * app<->bank pair can be the same payment; two app reports (or two bank reports)
 * are two payments.
 */
const channelOf = (source: string): 'app' | 'bank' => (UPI_APP_LABELS.has(source) ? 'app' : 'bank');
const sourceOf = (item: InboxItem) => item.sourceKey ?? `label:${item.source}`;
const isPendingLike = (i: InboxItem) => i.status === 'pending' || i.status === 'adding';

/** Drops raw notification text from items that no longer need it. */
function minimize(item: InboxItem): InboxItem {
  const { rawText, rawTitle, claimedAt, submission, expenseRequestId, ...rest } = item;
  return rest;
}

/** Keeps every pending item (up to a safety cap) and the newest processed ones. */
export function compactStore(store: InboxStore): InboxStore {
  const byNewest = (a: InboxItem, b: InboxItem) => b.whenMs - a.whenMs;
  const pending = store.items.filter(isPendingLike).sort(byNewest);
  const claimed = pending.filter((item) => item.submission);
  const unclaimed = pending.filter((item) => !item.submission).slice(0, Math.max(0, INBOX_LIMITS.maxPending - claimed.length));
  const processed = store.items.filter((i) => !isPendingLike(i)).sort(byNewest).slice(0, INBOX_LIMITS.maxProcessed);
  const seen = Array.from(new Set([...store.seen, ...store.items.map((i) => i.id)])).slice(-INBOX_LIMITS.maxSeenIds);
  return { version: 2, items: [...claimed, ...unclaimed, ...processed].sort(byNewest), seen };
}

/**
 * Merges native events into a store. Returns the number of new pending items.
 * - An event whose id is already known (in the queue or remembered) is skipped.
 * - The same payment reported on the other channel (payment app <-> bank SMS /
 *   bank app / alert email) within the twin window, with the same amount and
 *   payee, is merged into the existing item; each item absorbs at most one report
 *   per other app, so two genuine identical payments each keep their own item.
 *   Two payment-app reports, or two bank reports, are never merged.
 * - Repeats from the same app are never merged here (that is the native
 *   re-post de-duplication's job), so legitimate repeated payments are kept.
 */
export function mergeEvents(store: InboxStore, events: RawInboxEvent[]): { store: InboxStore; added: number } {
  const items = store.items.map((i) => ({ ...i }));
  const known = new Set<string>([...store.seen, ...items.map((i) => i.id)]);
  const seen = [...store.seen];
  const fresh: InboxItem[] = [];

  for (const evt of events) {
    const parsed = parseEventToExpense(evt);
    if (!parsed || known.has(parsed.id)) continue;
    known.add(parsed.id);

    const pool = [...fresh, ...items];
    const twin = pool.find(
      (c) =>
        sourceOf(c) !== parsed.sourceKey &&
        channelOf(c.source) !== channelOf(parsed.source) &&
        c.amount === parsed.amount &&
        normPayee(c.payee) === normPayee(parsed.payee) &&
        Math.abs(c.whenMs - parsed.whenMs) <= INBOX_LIMITS.twinWindowMs &&
        !(c.twinSources ?? []).includes(parsed.sourceKey ?? '')
    );
    if (twin) {
      twin.twinSources = [...(twin.twinSources ?? []), parsed.sourceKey ?? parsed.source];
      seen.push(parsed.id);
      continue;
    }
    fresh.push({ ...parsed, status: 'pending' });
  }

  return { store: compactStore({ version: 2, items: [...fresh, ...items], seen }), added: fresh.length };
}

function normalizeLegacyItems(raw: unknown): InboxItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((i) => i && typeof i.id === 'string' && typeof i.amount === 'number') as InboxItem[];
}

// ---------------------------------------------------------------------------
// Session, lock and storage
// ---------------------------------------------------------------------------

let activeUserId: string | null = null;
let sessionEpoch = 0;
let queueTail: Promise<unknown> = Promise.resolve();
let inFlightSync: { epoch: number; promise: Promise<number> } | null = null;
let lastSyncFailed = false;
const submissionsInFlight = new Set<string>();
// The last owner acknowledged by native storage. Undefined means the owner is unknown.
let nativeOwnerApplied: string | null | undefined;
let nativeOwnerChain: Promise<unknown> = Promise.resolve();
let leaseRenewedFor: { userId: string; at: number } | null = null;

/** Serializes native operations without letting a failed operation block later ones. */
function withNativeOwnerLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = nativeOwnerChain.then(fn);
  nativeOwnerChain = run.catch(() => undefined);
  return run;
}

function syncNativeOwner(next: string | null): Promise<boolean> {
  if (Platform.OS !== 'android') return Promise.resolve(true);
  return withNativeOwnerLock(() => applyNativeOwner(next));
}

async function applyNativeOwner(next: string | null): Promise<boolean> {
  if (nativeOwnerApplied === next) return true;
  nativeOwnerApplied = undefined;
  if (!(await setCaptureOwner(next))) return false;
  nativeOwnerApplied = next;
  return true;
}

/**
 * `background`: a widget task in a process where the app itself has not started, so no
 * account is bound in JS yet. Native storage still checks the owner on every drain and ack.
 */
type Session = { userId: string; epoch: number; background?: boolean };

function currentSession(): Session | null {
  return activeUserId ? { userId: activeUserId, epoch: sessionEpoch } : null;
}

function assertSession(s: Session): void {
  if (s.epoch !== sessionEpoch || (s.background ? null : s.userId) !== activeUserId) throw new StaleSessionError();
}

/** Serializes every queue read-modify-write. A failed task never blocks later ones. */
function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queueTail.then(fn, fn);
  queueTail = run.catch(() => undefined);
  return run;
}

/** Reads the active user's queue (never touches the legacy device-wide queue). */
async function readStore(s: Session): Promise<InboxStore> {
  const raw = await AsyncStorage.getItem(storageKeyFor(s.userId));
  if (!raw) return { version: 2, items: [], seen: [] };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.items)) {
      return { version: 2, items: normalizeLegacyItems(parsed.items), seen: Array.isArray(parsed.seen) ? parsed.seen : [] };
    }
  } catch {
    // Keep the unreadable file intact so pending claims cannot be replaced by a drain.
  }
  throw new InboxClaimError('unavailable');
}

async function readLegacyItems(): Promise<InboxItem[] | null> {
  const raw = await AsyncStorage.getItem(LEGACY_STORAGE_KEY);
  if (raw == null) return null;
  try {
    return normalizeLegacyItems(JSON.parse(raw));
  } catch {
    return []; // unreadable legacy data is left in place, never deleted here
  }
}

/** Writes the user's queue. Throws on failure (callers must not ack native events then). */
async function writeStore(s: Session, store: InboxStore): Promise<void> {
  assertSession(s);
  await AsyncStorage.setItem(storageKeyFor(s.userId), JSON.stringify(compactStore(store)));
  if (!s.background) notifyChange();
}

const changeListeners = new Set<() => void>();
function notifyChange(): void {
  for (const listener of changeListeners) listener();
}

/** Moves the native queue into the account's store. Call under the queue lock. */
async function drain(s: Session): Promise<{ added: number; failed: boolean }> {
  let added = 0;
  for (let round = 0; round < INBOX_LIMITS.maxDrainRounds; round++) {
    assertSession(s);
    const batch = await beginDrain(s.userId);
    if (batch.failed) return { added, failed: true };
    if (batch.events.length === 0) break;

    assertSession(s); // user switched while draining: leave the batch for the next session
    const merged = mergeEvents(await readStore(s), batch.events);
    await writeStore(s, merged.store); // throws -> batch not acknowledged -> retried later
    added += merged.added;

    if (!batch.batchId) break;
    assertSession(s);
    if (!(await ackDrain(s.userId, batch.batchId))) break; // will be re-delivered and de-duplicated
  }
  return { added, failed: false };
}

/** Items to review, newest first (includes interrupted 'adding' items, flagged maybeAdded). */
function pendingItems(store: InboxStore): PendingInboxItem[] {
  const now = Date.now();
  return store.items
    .filter((i) => i.status === 'pending' || (i.status === 'adding' &&
      (i.submission || now - (i.claimedAt ?? 0) > INBOX_LIMITS.claimStaleMs)))
    .map((i) => (i.status === 'adding' && !i.submission ? { ...i, maybeAdded: true } : i))
    .sort((a, b) => b.whenMs - a.whenMs);
}

/** Runs a queue mutation for the active user under the lock. */
function mutate<T>(fallback: T, fn: (s: Session, store: InboxStore) => Promise<T> | T, accountId?: string): Promise<T> {
  const s = currentSession();
  if (!s || (accountId !== undefined && s.userId !== accountId)) return Promise.resolve(fallback);
  return withQueueLock(async () => {
    assertSession(s);
    const store = await readStore(s);
    assertSession(s);
    return fn(s, store);
  }).catch((e) => {
    if (e instanceof StaleSessionError) return fallback;
    throw e;
  });
}

function setStatus(store: InboxStore, id: string, update: (i: InboxItem) => InboxItem): boolean {
  const idx = store.items.findIndex((i) => i.id === id);
  if (idx === -1) return false;
  store.items[idx] = update(store.items[idx]);
  return true;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const InboxService = {
  isListenerEnabled,
  openAccessSettings,

  /**
   * Binds the inbox to the signed-in account (null when signed out). Changing it
   * invalidates any sync or mutation still running for the previous account, and
   * points native capture at the new account (null stops capture). The returned
   * promise reports whether Android acknowledged the change; sign-out awaits it.
   */
  setActiveUser(userId: string | null): Promise<boolean> {
    const next = userId || null;
    if (next !== activeUserId) {
      lastSyncFailed = false;
      activeUserId = next;
      sessionEpoch += 1;
      inFlightSync = null;
      leaseRenewedFor = null;
    }
    return syncNativeOwner(next);
  },

  /**
   * Extends native capture for `userId` by CAPTURE_LEASE_MS. Call only when the
   * account's session was just confirmed by sign-in, refresh, or server validation.
   * Ignored unless
   * `userId` is the bound account. Applied in order with owner changes.
   */
  renewCaptureLease(userId: string): Promise<void> {
    if (Platform.OS !== 'android') return Promise.resolve();
    const now = Date.now();
    const epoch = sessionEpoch;
    return withNativeOwnerLock(async () => {
      if (epoch !== sessionEpoch || activeUserId !== userId) return;
      if (leaseRenewedFor?.userId === userId && now - leaseRenewedFor.at < LEASE_RENEW_EVERY_MS) return;
      if (!(await applyNativeOwner(userId)) || epoch !== sessionEpoch) return;
      if (await renewCaptureLease(userId, now + CAPTURE_LEASE_MS)) {
        leaseRenewedFor = { userId, at: now };
        notifyChange();
      } else {
        nativeOwnerApplied = undefined;
      }
    });
  },

  /** True if the last sync could not read the native queue (events stay safely on disk). */
  lastSyncFailed(): boolean {
    return lastSyncFailed;
  },

  /**
   * Drains native notification events into the active user's queue.
   * Concurrent callers share one run. Returns the number of new pending items.
   * Never throws.
   */
  syncNow(accountId?: string): Promise<number> {
    const s = currentSession();
    if (!s || (accountId !== undefined && s.userId !== accountId)) return Promise.resolve(0);
    if (inFlightSync && inFlightSync.epoch === s.epoch) return inFlightSync.promise;

    const promise = withQueueLock(async () => {
      const { added, failed } = await drain(s);
      assertSession(s);
      lastSyncFailed = failed;
      return added;
    }).catch((e) => {
      if (!(e instanceof StaleSessionError)) lastSyncFailed = true;
      return 0;
    });

    const entry = { epoch: s.epoch, promise };
    inFlightSync = entry;
    promise.finally(() => {
      if (inFlightSync === entry) inFlightSync = null;
    });
    return promise;
  },

  /** Pending items, newest first (includes interrupted 'adding' items, flagged maybeAdded). */
  getPending(accountId?: string): Promise<PendingInboxItem[]> {
    return mutate<PendingInboxItem[]>([], (_s, store) => pendingItems(store), accountId);
  },

  /**
   * The Inbox of the account bound on this phone, for the home-screen widget; null when
   * signed out. Newly captured payments are included even when Android started only the
   * widget task: the account then comes from native storage, which sign-out clears.
   * Rejects if the queue cannot be read.
   */
  async snapshot(): Promise<InboxSnapshot | null> {
    const bound = currentSession();
    if (bound) {
      await withNativeOwnerLock(async () => undefined); // an account change still being applied natively
      await this.syncNow(bound.userId);
    }
    const background = { epoch: sessionEpoch, background: true };
    return withQueueLock(async () => {
      const status = await getCaptureStatus();
      if (!status || (bound && bound.userId !== status.owner)) return null;
      const s: Session = bound ?? { userId: status.owner, ...background };
      assertSession(s);
      if (!bound) await drain(s);
      const store = await readStore(s);
      assertSession(s);
      return { accountId: s.userId, capture: status.state, items: pendingItems(store) };
    });
  },

  /** Runs after the signed-in account's queue or capture consent changes. */
  onChange(listener: () => void): () => void {
    changeListeners.add(listener);
    return () => { changeListeners.delete(listener); };
  },

  /**
   * The ids of the items this device holds for an account (read only). Account
   * deletion (#15) removes their submission records before forgetAccount()
   * removes the queue, so a failed or interrupted cleanup can always retry.
   * Rejects if the queue cannot be read: the caller must not treat that as empty.
   */
  accountItemIds(accountId: string): Promise<string[]> {
    if (!accountId) return Promise.reject(new Error('No account.'));
    return withQueueLock(async () => {
      const raw = await AsyncStorage.getItem(storageKeyFor(accountId));
      if (raw === null) return [];
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) return [];
      return parsed.items.map((item: { id?: unknown }) => item?.id).filter((id: unknown): id is string => typeof id === 'string');
    });
  },

  /**
   * Deletes everything this device keeps in the Inbox for an account that was
   * deleted (#15): its queue here and, natively, its captured notifications and
   * capture consent. Refused for the bound account: sign out first (that stops
   * capture). Call only after the items' submission records are removed.
   * Returns whether the native side confirmed the purge.
   */
  forgetAccount(accountId: string): Promise<{ nativeCleared: boolean }> {
    if (!accountId || accountId === activeUserId) {
      return Promise.reject(new Error('Sign out before forgetting this account.'));
    }
    return withQueueLock(async () => {
      await AsyncStorage.removeItem(storageKeyFor(accountId));
      const nativeCleared = Platform.OS !== 'android' || await forgetOwner(accountId);
      return { nativeCleared };
    });
  },

  setAccountConsent(accountId: string, allowed: boolean): Promise<boolean> {
    const s = currentSession();
    if (s?.userId !== accountId) return Promise.resolve(false);
    return withNativeOwnerLock(async () => {
      assertSession(s);
      if (!(await applyNativeOwner(accountId))) return false;
      assertSession(s);
      const applied = await inboxConsent.setConsent(accountId, allowed);
      if (applied) notifyChange();
      assertSession(s);
      return applied;
    }).catch(() => false);
  },

  /**
   * Claims a detected payment for v2. Both the secure request and queue claim
   * must be durable before the caller receives a handle. The same account and
   * item stay locked until the caller releases the process-local handle.
   */
  async claimExpense<T extends NonNullable<InboxItem['submission']>>(
    accountId: string, id: string, prepare: (item: InboxItem) => Promise<T>,
  ) {
    const s = currentSession();
    if (s?.userId !== accountId) throw new StaleSessionError();
    const lockKey = JSON.stringify([accountId, id]);
    if (submissionsInFlight.has(lockKey)) throw new InboxClaimError('in-progress');
    submissionsInFlight.add(lockKey);
    const release = () => { submissionsInFlight.delete(lockKey); };
    const check = () => assertSession(s);
    try {
      const saved = await withQueueLock(async () => {
        check();
        const store = await readStore(s);
        check();
        const item = store.items.find((row) => row.id === id);
        if (!item) throw new InboxClaimError('missing');
        if (!isPendingLike(item)) throw new InboxClaimError('already-handled');
        if (!item.submission && item.status === 'adding' &&
            Date.now() - (item.claimedAt ?? 0) <= INBOX_LIMITS.claimStaleMs) throw new InboxClaimError('in-progress');
        const record = await prepare(item);
        const { requestId, spaceId } = record;
        if (item.submission && (item.submission.requestId !== requestId || item.submission.spaceId !== spaceId)) {
          throw new InboxClaimError('unavailable');
        }
        setStatus(store, id, (row) => ({ ...row, status: 'adding', expenseRequestId: requestId, submission: { requestId, spaceId } }));
        try { await writeStore(s, store); }
        catch { check(); throw new InboxClaimError('unavailable'); }
        check();
        return record;
      });
      return {
        saved, check, release,
        finish(status: 'added' | 'ignored' | 'pending') {
          return withQueueLock(async () => {
            check();
            const store = await readStore(s);
            check();
            const item = store.items.find((row) => row.id === id);
            if (item?.submission?.requestId !== saved.requestId || item.submission.spaceId !== saved.spaceId) {
              throw new InboxClaimError('unavailable');
            }
            setStatus(store, id, (row) => {
              if (status !== 'pending') return { ...minimize(row), status };
              const { claimedAt, submission, ...rest } = row;
              return { ...rest, status };
            });
            await writeStore(s, store);
            check();
          });
        },
      };
    } catch (err) {
      release();
      throw err;
    }
  },

  async getPendingCount(): Promise<number> {
    return (await this.getPending()).length;
  },

  /**
   * Reserves an item before creating its expense, so a double tap or a second
   * screen cannot create it twice. 'claimed' means go ahead.
   */
  claimForAdd(id: string): Promise<ClaimResult> {
    return mutate<ClaimResult>('no-session', async (s, store) => {
      const item = store.items.find((i) => i.id === id);
      if (!item) return 'missing';
      if (item.status === 'added') return 'already-added';
      if (item.status === 'ignored') return 'missing';
      if (item.submission) return 'in-progress';
      const now = Date.now();
      if (item.status === 'adding' && now - (item.claimedAt ?? 0) <= INBOX_LIMITS.claimStaleMs) return 'in-progress';
      setStatus(store, id, (i) => ({ ...i, status: 'adding', claimedAt: now }));
      await writeStore(s, store);
      return 'claimed';
    });
  },

  /** Marks a claimed item added (after the expense was created). Retries a failed write. */
  async completeAdd(id: string): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await mutate(false, async (s, store) => {
          if (store.items.some((item) => item.id === id && item.submission)) return false;
          if (!setStatus(store, id, (i) => ({ ...minimize(i), status: 'added' }))) return false;
          await writeStore(s, store);
          return true;
        });
      } catch {
        await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
      }
    }
    return false;
  },

  /** Returns a claimed item to pending (expense creation failed). */
  releaseClaim(id: string): Promise<boolean> {
    return mutate(false, async (s, store) => {
      const item = store.items.find((i) => i.id === id);
      if (!item || item.status !== 'adding' || item.submission) return false;
      setStatus(store, id, (i) => {
        const { claimedAt, ...rest } = i;
        return { ...rest, status: 'pending' };
      });
      await writeStore(s, store);
      return true;
    });
  },

  /**
   * Size of the queue left by earlier versions (one queue for the whole device,
   * owner unknown). Counts only: no notification content is exposed before the
   * signed-in user chooses to import it.
   */
  getLegacyInboxSummary(accountId?: string): Promise<{ pending: number; total: number }> {
    const s = currentSession();
    if (!s || (accountId !== undefined && s.userId !== accountId)) return Promise.resolve({ pending: 0, total: 0 });
    return withQueueLock(async () => {
      const items = (await readLegacyItems()) ?? [];
      assertSession(s);
      return { pending: items.filter((i) => i.status === 'pending').length, total: items.length };
    }).catch(() => ({ pending: 0, total: 0 }));
  },

  /**
   * Moves the legacy device-wide queue into the signed-in user's queue. Requires
   * explicit consent from a confirmation prompt; never called automatically. The
   * legacy copy is removed only after the user's queue has been written.
   * Returns the number of items imported.
   */
  importLegacyInbox(consent: LegacyImportConsent, accountId?: string): Promise<number> {
    if (consent?.userConfirmed !== true) {
      return Promise.reject(new Error('Importing the earlier inbox requires the user\'s confirmation'));
    }
    return mutate(0, async (s, store) => {
      const legacy = await readLegacyItems();
      if (!legacy || legacy.length === 0) return 0;
      const existing = new Set([...store.seen, ...store.items.map((i) => i.id)]);
      const incoming = legacy.filter((i) => !existing.has(i.id));
      await writeStore(s, { ...store, items: [...store.items, ...incoming] });
      assertSession(s);
      await AsyncStorage.removeItem(LEGACY_STORAGE_KEY);
      return incoming.length;
    }, accountId);
  },

  /** Kept for compatibility: same as completeAdd. */
  markAdded(id: string): Promise<boolean> {
    return this.completeAdd(id);
  },

  markIgnored(id: string, accountId?: string): Promise<boolean> {
    return mutate(false, async (s, store) => {
      const item = store.items.find((i) => i.id === id);
      if (!item || item.submission || !isPendingLike(item) ||
          (item.status === 'adding' && Date.now() - (item.claimedAt ?? 0) <= INBOX_LIMITS.claimStaleMs)) return false;
      setStatus(store, id, (i) => ({ ...minimize(i), status: 'ignored' }));
      await writeStore(s, store);
      return true;
    }, accountId);
  },

  ignoreAll(accountId?: string): Promise<number> {
    return mutate(0, async (s, store) => {
      const now = Date.now();
      let count = 0;
      store.items = store.items.map((i) => {
        const interrupted = i.status === 'adding' && now - (i.claimedAt ?? 0) > INBOX_LIMITS.claimStaleMs;
        if (!i.submission && (i.status === 'pending' || interrupted)) {
          count++;
          return { ...minimize(i), status: 'ignored' };
        }
        return i;
      });
      if (count > 0) await writeStore(s, store);
      return count;
    }, accountId);
  },
};

/** Test-only: reset module state between tests. */
export function __resetInboxForTests(): void {
  activeUserId = null;
  sessionEpoch += 1;
  inFlightSync = null;
  queueTail = Promise.resolve();
  lastSyncFailed = false;
  nativeOwnerApplied = undefined;
  submissionsInFlight.clear();
  nativeOwnerChain = Promise.resolve();
  leaseRenewedFor = null;
}
