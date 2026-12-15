/**
 * Everything this device keeps for one account, removed after that account was
 * deleted (#15). Runs only after sign-out, which has already removed the session
 * from SecureStore, stopped notification capture, unbound widgets and cleared
 * Credential Manager state. Each step is best effort; the result says whether
 * everything was confirmed gone (if not, account deletion retries later).
 *
 * | Data                                   | Where                                          |
 * |----------------------------------------|------------------------------------------------|
 * | Expense Inbox queue and parsed items   | AsyncStorage `expense.inbox.v3.<id>`           |
 * | Captured notifications, capture consent | native `inbox_owned/<id>/`, preferences       |
 * | Inbox submission records               | SecureStore `inbox.submission.v1.<id>.<item>`  |
 * | Pending (retry-safe) financial requests | SecureStore `financial.v1.<id>.<space>.<kind>` |
 * | Onboarding draft                       | SecureStore `moneymate.onboarding.v1.<id>`     |
 * | This device's push token record        | SecureStore `push.device.v1.<id>`              |
 * | Home-screen widget selections          | SecureStore `widget.space.v2.<widget>`         |
 */
import { pendingKinds, pendingMutationKey } from './financialMutations';
import { inboxSubmissionKey } from './inboxSubmissions';
import type { SessionStorage } from './secureSessionStorage';
import type { AccountSnapshot } from './accountDeletion';

export interface AccountPurgeDeps {
  storage: Pick<SessionStorage, 'removeItem'>;
  forgetInbox(accountId: string): Promise<{ itemIds: string[]; nativeCleared: boolean }>;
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
      } catch {
        complete = false;
      }
    };

    try {
      const { itemIds, nativeCleared } = await deps.forgetInbox(accountId);
      if (!nativeCleared) complete = false;
      for (const id of itemIds) await remove(inboxSubmissionKey(accountId, id));
    } catch {
      complete = false; // e.g. still bound: retried later
    }
    for (const spaceId of snapshot.spaceIds) {
      for (const kind of pendingKinds) await remove(pendingMutationKey({ accountId, spaceId }, kind));
    }
    try {
      await deps.clearOnboardingDraft(accountId);
    } catch {
      complete = false;
    }
    await remove(pushDeviceKey(accountId));
    await deps.forgetWidgets(accountId).catch(() => undefined);
    return complete;
  };
}
