/** The app's account deletion (#15), wired to the real services. No network on import. */
import { Platform } from 'react-native';
import { authService } from './auth';
import { createAccountDeletion, type AccountDeletion } from './accountDeletion';
import { createAccountPurge } from './accountDataPurge';
import { InboxService } from './inbox';
import { inboxConsent } from './inboxConsent';
import { onboardingDraftStore } from './onboardingDraft';
import { createChunkedSecureStorage, createSecureStoreBackend } from './secureSessionStorage';
import { supabase } from './supabase';
import { forgetInboxWidgets } from '../widgets/ExpenseInboxWidget';
import { forgetAccountWidgets } from '../widgets/GroupBalanceWidget';

// Same key layout as the stores that wrote the records (financial requests, Inbox submissions).
const recordStorage = createChunkedSecureStorage(createSecureStoreBackend(), { preserveUnreadable: true });

export const purgeAccountData = createAccountPurge({
  storage: recordStorage,
  inboxItemIds: (accountId) => InboxService.accountItemIds(accountId),
  forgetInbox: (accountId) => InboxService.forgetAccount(accountId),
  clearOnboardingDraft: (accountId) => onboardingDraftStore.clear(accountId),
  forgetWidgets: async (accountId) => {
    await forgetInboxWidgets(accountId);
    await forgetAccountWidgets(accountId);
  },
});

export const accountDeletion: AccountDeletion | null = supabase && authService
  ? createAccountDeletion({
      client: supabase,
      currentAccount: () => {
        const state = authService!.getState();
        if (state.status === 'loading') return undefined;
        return state.status === 'signedIn' ? state.userId : null;
      },
      signOut: () => authService!.signOut(),
      // Spaces this account belongs to (own membership rows are readable under RLS),
      // to find its pending requests on this device. Pinned to the checked token.
      snapshot: async (accountId, accessToken) => {
        const { data, error } = await supabase!.from('space_members').select('space_id')
          .eq('user_id', accountId).setHeader('Authorization', `Bearer ${accessToken}`);
        if (error) return { spaceIds: [] };
        return { spaceIds: [...new Set((data ?? []).map((row) => row.space_id))] };
      },
      purge: purgeAccountData,
      // Capture must be confirmed stopped before the request is sent. Where it
      // cannot run (not Android, no native module) there is nothing to stop.
      pauseCapture: async (accountId) => {
        if (Platform.OS !== 'android' || !inboxConsent.supported()) return true;
        return InboxService.setAccountConsent(accountId, false);
      },
      // Protected: an unreadable record throws instead of being wiped.
      markers: recordStorage,
    })
  : null;
