/**
 * Everything this device keeps for one account, removed after that account was
 * deleted (#15). Runs only after sign-out, which has already removed the session
 * from SecureStore, stopped notification capture, unbound widgets and cleared
 * Credential Manager state. Each step is best effort; the result says whether
 * everything was confirmed gone (if not, account deletion retries later).
 * Ordering keeps a retry able to find everything: Inbox submission records are
 * removed before the queue that lists their ids, and pending financial requests
 * are found through this device's own index (not only the server's space list,
 * which no longer includes spaces whose membership ended).
 *
 * | Data                                   | Where                                          |
 * |----------------------------------------|------------------------------------------------|
 * | Expense Inbox queue and parsed items   | AsyncStorage `expense.inbox.v3.<id>`           |
 * | Captured notifications, capture consent | native `inbox_owned/<id>/`, preferences       |
 * | Inbox submission records               | SecureStore `inbox.submission.v1.<id>.<item>`  |
 * | Pending (retry-safe) financial requests | SecureStore `financial.v1.<id>.<space>.<kind>` |
 * | Index of spaces with pending requests  | SecureStore `financial.index.v1.<id>`          |
 * | Onboarding draft                       | SecureStore `moneymate.onboarding.v1.<id>`     |
 * | This device's push token record        | SecureStore `push.device.v1.<id>`              |
 * | Add button's last space and categories | SecureStore `add.prefs.v1.<id>`                |
 * | Home-screen widget selections          | SecureStore `widget.space.v2.<widget>`         |
 * | Inbox widget choice                    | AsyncStorage `widget.inbox.v1.<widget>`        |
 */
import { parsePendingIndex, pendingIndexKey, pendingKinds, pendingMutationKey } from './financialMutations';
import { inboxSubmissionKey } from './inboxSubmissions';
import { addPrefsKey } from './addPreferences';
import type { SessionStorage } from './secureSessionStorage';
import type { AccountSnapshot } from './accountDeletion';

export interface AccountPurgeDeps {
  storage: Pick<SessionStorage, 'getItem' | 'removeItem'>;
  /** Ids of the Inbox items held for the account; rejects if they cannot be read. */
  inboxItemIds(accountId: string): Promise<string[]>;
  forgetInbox(accountId: string): Promise<{ nativeCleared: boolean }>;
  clearOnboardingDraft(accountId: string): Promise<void>;
  forgetWidgets(accountId: string): Promise<void>;
}

export const pushDeviceKey = (accountId: string) => `push.device.v1.${accountId}`;

export function createAccountPurge(deps: AccountPurgeDeps) {
  return async function purgeAccount(accountId: string, snapshot: AccountSnapshot): Promise<boolean> {
    let complete = true;
    const remove = async (key: string) => {
      try {
        await deps.storage.removeItem(key);
        return true;
      } catch {
        complete = false;
        return false;
      }
    };

    // Inbox: submission records first; the queue (which lists their ids) only
    // once every one of them is gone, so an interrupted run can still find them.
    try {
      const itemIds = await deps.inboxItemIds(accountId);
      let removedAll = true;
      for (const id of itemIds) removedAll = (await remove(inboxSubmissionKey(accountId, id))) && removedAll;
      if (removedAll) {
        const { nativeCleared } = await deps.forgetInbox(accountId);
        if (!nativeCleared) complete = false;
      }
    } catch {
      complete = false; // unreadable queue, or still bound: retried later
    }

    // Pending financial requests: every space this device indexed for the
    // account, plus the server's list taken before deletion.
    let indexed: string[] = [];
    let indexRead = true;
    try {
      indexed = parsePendingIndex(await deps.storage.getItem(pendingIndexKey(accountId)));
    } catch {
      indexRead = false;
      complete = false;
    }
    let removedAllPending = true;
    for (const spaceId of new Set([...indexed, ...snapshot.spaceIds])) {
      for (const kind of pendingKinds) {
        removedAllPending = (await remove(pendingMutationKey({ accountId, spaceId }, kind))) && removedAllPending;
      }
    }
    // The index goes last, only when everything it lists is confirmed removed.
    if (indexRead && removedAllPending) await remove(pendingIndexKey(accountId));
    try {
      await deps.clearOnboardingDraft(accountId);
    } catch {
      complete = false;
    }
    await remove(pushDeviceKey(accountId));
    await remove(addPrefsKey(accountId));
    await deps.forgetWidgets(accountId).catch(() => undefined);
    return complete;
  };
}
